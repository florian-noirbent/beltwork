import type { StationSnapshotResponse } from '@beltwork/contracts'
import {
  depletesAsteroid,
  isLaunchUnderpowered,
  isMiningOperationActive,
  isStationOverCapacity,
  launchMiningOperation,
  miningRecallRefusal,
  recallMiningOperation,
  replaceMiningOperation,
  stationRigsAway,
  withMiningOperation,
  type MiningTransition,
} from '@beltwork/domain'
import { randomUUID } from 'node:crypto'
import {
  settleStationOfPlayerIdempotently,
  type IdempotentRequest,
} from '../application/idempotent-command.js'
import type { StationCommandPreparation } from '../application/settle-station.js'
import type { Tx } from '../db/client.js'
import { ApiError } from '../errors/api-error.js'
import { asteroidPositionAt } from '../infra/asteroid-position.js'
import {
  loadMiningAsteroid,
  loadScannedRemainingUnits,
  saveAsteroidUnitsChange,
} from '../infra/mining-operations.js'
import { mapRules } from '../map/config.js'
import { requestAsteroidBeltTopUp } from './asteroid-belt.service.js'
import { asteroidYieldMultiplierForTemplate, miningDocksCapacity } from './mining-config.service.js'
import { readStationSnapshot } from './station.service.js'
import { idempotentSettleDeps } from './station-settlement.js'
import type { AppServices } from '../types/api.js'

/** Within this time after its launch, a recalled rig is home at once with nothing mined. */
export const IMMEDIATE_OUTBOUND_RECALL_WINDOW_MS = 10_000

class MiningOperationError extends ApiError<
  | 'station_not_found'
  | 'asteroid_not_found'
  | 'scan_required'
  | 'asteroid_exhausted'
  | 'operation_not_found'
  | 'operation_not_recallable'
  | 'no_available_mining_rig'
  | 'storage_full'
  | 'insufficient_power'
> {}

type StartMiningOperationInput = {
  asteroidId: string
}

type RecallMiningOperationInput = {
  operationId: string
}

/**
 * A mining command in the settle sequence. `decided` gives the transition that the command chose,
 * whose asteroid change the caller writes after the settle, since the settle returns only the
 * station.
 */
type MiningCommand = {
  readonly prepareCommand: StationCommandPreparation<Tx>
  readonly decided: () => MiningTransition
}

function decisionHolder(): {
  readonly decide: (transition: MiningTransition) => void
  readonly decided: () => MiningTransition
} {
  let held: MiningTransition | null = null
  return {
    decide: (transition) => {
      held = transition
    },
    decided: () => {
      if (held === null) {
        throw new Error('the mining command has not run')
      }
      return held
    },
  }
}

/** Its preparation locks the asteroid after the station (ADR-0003, section 5). */
function launchCommand(services: AppServices, asteroidId: string): MiningCommand {
  const decision = decisionHolder()
  const { worldBounds } = mapRules(services.catalog)
  return {
    decided: decision.decided,
    prepareCommand: async (tx, settled) => {
      const asteroidRow = await loadMiningAsteroid(tx, asteroidId, { lock: true })
      const scannedUnits = asteroidRow
        ? await loadScannedRemainingUnits(tx, settled.playerId, asteroidRow.id)
        : null
      return (station, at) => {
        const asteroid = asteroidRow && {
          ...asteroidRow,
          position: asteroidPositionAt(asteroidRow, at, worldBounds),
          yieldMultiplier: asteroidYieldMultiplierForTemplate(
            services.catalog,
            asteroidRow.templateId,
          ),
        }
        const docks = miningDocksCapacity(station, services.miningDockRig)
        const launch = launchMiningOperation({
          id: randomUUID(),
          at,
          // Without docks the launch is refused for want of a rig slot, and reads neither the cargo
          // nor the rate.
          rig: { ...services.miningDockRig, cargoUnits: docks?.cargoUnits ?? 0 },
          rigSlots: docks?.rigSlots ?? 0,
          docksRateMultiplier: docks?.rateMultiplier ?? 1,
          activeOperations: stationRigsAway(station),
          stationPosition: station.position,
          asteroid,
          estimatedAsteroidRemainingUnits: scannedUnits,
          stationOverCapacity: isStationOverCapacity(station, services.stationRules),
          launchUnderpowered: isLaunchUnderpowered(station, services.stationRules),
        })
        if (!launch.ok) {
          throw new MiningOperationError(launch.refusal.code)
        }
        decision.decide(launch.transition)
        return withMiningOperation(station, launch.transition.operation)
      }
    },
  }
}

function recallCommand(operationId: string): MiningCommand {
  const decision = decisionHolder()
  return {
    decided: decision.decided,
    prepareCommand: async (tx, settled) => {
      const operation = settled.miningOperations.find(
        (candidate) => candidate.id === operationId && isMiningOperationActive(candidate),
      )
      const asteroidRow =
        operation && miningRecallRefusal(operation) === null
          ? await loadMiningAsteroid(tx, operation.asteroidId, { lock: true })
          : null

      return (station, at) => {
        if (!operation) {
          throw new MiningOperationError('operation_not_found')
        }
        const refusal = miningRecallRefusal(operation)
        if (refusal) {
          throw new MiningOperationError(refusal.code)
        }
        if (!asteroidRow) {
          throw new MiningOperationError('asteroid_not_found')
        }
        const recall = recallMiningOperation(operation, {
          at,
          asteroidRemainingUnits: asteroidRow.remainingUnits,
          instantRecallWindowMs: IMMEDIATE_OUTBOUND_RECALL_WINDOW_MS,
        })
        if (!recall.ok) {
          throw new MiningOperationError(recall.refusal.code)
        }
        decision.decide(recall.transition)
        return replaceMiningOperation(station, recall.transition.operation)
      }
    },
  }
}

/**
 * Settles the station, runs the command, writes the asteroid and the player's scan, and reads the
 * snapshot in one transaction. A launch that took the asteroid's last units also asks for a belt
 * top-up.
 */
async function runMiningCommand(
  services: AppServices,
  playerId: string,
  command: MiningCommand,
  idempotency: IdempotentRequest<StationSnapshotResponse> | null,
): Promise<StationSnapshotResponse> {
  const snapshot = await settleStationOfPlayerIdempotently(
    idempotentSettleDeps(services),
    {
      playerId,
      effectiveAt: services.clock.now().getTime(),
      trigger: 'command',
      prepareCommand: command.prepareCommand,
      idempotency,
    },
    async (tx, settled) => {
      const station = settled.state
      const { operation, asteroidChange } = command.decided()
      if (asteroidChange !== null) {
        const at = new Date(station.lastSimulatedAt)
        await saveAsteroidUnitsChange(
          tx,
          station.playerId,
          operation.asteroidId,
          asteroidChange,
          at,
        )
        if (depletesAsteroid(asteroidChange)) {
          await requestAsteroidBeltTopUp(tx, {
            trigger: 'depletion',
            asteroidId: operation.asteroidId,
            at,
          })
        }
      }
      return readStationSnapshot(services, tx, settled)
    },
  )

  if (!snapshot) {
    throw new MiningOperationError('station_not_found')
  }
  return snapshot
}

/**
 * The launch reserves its haul on the asteroid (ADR-0010). Two stations that launch at one asteroid
 * queue on its lock, so the second reserves from what the first left.
 */
export function startMiningOperationForPlayer(
  services: AppServices,
  playerId: string,
  input: StartMiningOperationInput,
  idempotency: IdempotentRequest<StationSnapshotResponse> | null = null,
): Promise<StationSnapshotResponse> {
  return runMiningCommand(
    services,
    playerId,
    launchCommand(services, input.asteroidId),
    idempotency,
  )
}

/**
 * The settle first ends every phase that was due, so the recall is right however late the worker
 * is. The units not mined go back to the asteroid (ADR-0010).
 */
export function recallMiningOperationForPlayer(
  services: AppServices,
  playerId: string,
  input: RecallMiningOperationInput,
  idempotency: IdempotentRequest<StationSnapshotResponse> | null = null,
): Promise<StationSnapshotResponse> {
  return runMiningCommand(services, playerId, recallCommand(input.operationId), idempotency)
}
