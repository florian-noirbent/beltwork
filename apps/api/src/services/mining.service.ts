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
import {
  loadMiningAsteroid,
  loadScannedRemainingUnits,
  saveAsteroidUnitsChange,
} from '../infra/mining-operations.js'
import { requestAsteroidBeltTopUp } from './asteroid-belt.service.js'
import { asteroidYieldMultiplierForTemplate, miningDocksCapacity } from './mining-config.service.js'
import { readStationSnapshot } from './station.service.js'
import { idempotentSettleDeps } from './station-settlement.js'
import type { AppServices } from '../types/api.js'

export {
  STATION_MINING_COMPLETED_EVENT_TYPE,
  STATION_MINING_RIG_ARRIVED_EVENT_TYPE,
  STATION_MINING_RIG_RETURNED_EVENT_TYPE,
} from '../infra/mining-operations.js'

/**
 * Time after its launch within which a recalled rig is home at once, with nothing mined
 * (`recallMiningOperation` of `@beltwork/domain`).
 */
export const IMMEDIATE_OUTBOUND_RECALL_WINDOW_MS = 10_000

/** Failure of a mining command, answered by the error handler with its code. */
export class MiningOperationError extends ApiError<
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
 * A mining command in the settle sequence (`StationCommandPreparation`): its preparation reads and
 * locks the asteroid, its command decides with a transition of `@beltwork/domain` and changes the
 * station's operations, and `decided` then gives that transition, whose asteroid change the
 * caller writes after the settle. The transition is kept here between the command and that write,
 * since the settle returns only the station.
 */
type MiningCommand = {
  readonly prepareCommand: StationCommandPreparation<Tx>
  /**
   * The transition the command decided.
   *
   * @throws Error when the command has not run, which is a bug of the caller.
   */
  readonly decided: () => MiningTransition
}

/**
 * Holds the transition a mining command decides, for the write after the settle.
 *
 * @returns A setter for the command and the reader of `MiningCommand.decided`.
 */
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

/**
 * The launch command (ADR-0010): its preparation locks the asteroid (after the station, in the
 * lock order of ADR-0003, section 5) and reads it with the player's scan of it; its command calls
 * `launchMiningOperation` at the settle instant and adds the new operation to the station, or
 * throws the refusal. The launch fixes the rig's cargo from the docks'
 * level, and the operation's mining rate from the rig, the docks' rate
 * multiplier at their level when the command runs, and the yield multiplier of the asteroid's
 * template (roadmap item `P5-02`).
 *
 * @param services Application services, for the rig, the catalog and the station rules.
 * @param asteroidId Asteroid to mine.
 * @returns The command.
 */
function launchCommand(services: AppServices, asteroidId: string): MiningCommand {
  const decision = decisionHolder()
  return {
    decided: decision.decided,
    prepareCommand: async (tx, settled) => {
      const asteroidRow = await loadMiningAsteroid(tx, asteroidId, { lock: true })
      const scannedUnits = asteroidRow
        ? await loadScannedRemainingUnits(tx, settled.playerId, asteroidRow.id)
        : null
      const asteroid = asteroidRow && {
        ...asteroidRow,
        yieldMultiplier: asteroidYieldMultiplierForTemplate(
          services.catalog,
          asteroidRow.templateId,
        ),
      }
      return (station, at) => {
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

/**
 * The recall command (ADR-0010): its preparation finds the operation among the settled station's
 * active ones, in which every phase that ended before the recall has ended, at its own instant,
 * and locks and reads its asteroid when the rig can be recalled; its command calls
 * `recallMiningOperation` at the settle instant and replaces the operation, or throws the
 * refusal.
 *
 * @param operationId Operation to recall.
 * @returns The command.
 */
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
 * Runs a mining command on the player's station: settles the station at the clock time under its
 * lock, so every phase end due by then is applied first (roadmap item `P5-09`), runs the command
 * in the settle and saves the station with its operations, then writes the units the command moved
 * on the asteroid and the player's scan of it, asks for a belt top-up at the command's instant
 * when a launch took the asteroid's last units (`requestAsteroidBeltTopUp`, roadmap item
 * `P5-04`), and reads the snapshot, all in one transaction. A refused command rolls the settle
 * back with it.
 *
 * @param services Application services.
 * @param playerId Owner of the station.
 * @param command The launch or the recall.
 * @param idempotency The idempotency key of the request, or `null`. A request repeated with the
 *   same key answers with the stored snapshot of the first (`settleStationOfPlayerIdempotently`).
 * @returns The snapshot after the command.
 * @throws MiningOperationError when the player has no station, or the command is refused.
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
 * Launches a mining rig from the player's station (`POST /v1/mining/operations`) with the launch
 * command (`launchCommand`, `runMiningCommand`): the new operation reserves its haul on the
 * asteroid (ADR-0010) and joins the station, whose simulation then ends its phases. Two stations
 * that launch at one asteroid at once queue on the asteroid's lock, so the second reserves from
 * what the first left. The launch needs the player's scan of the asteroid (decision D18), which it
 * then refreshes with the units it saw. It is refused while the settled station is over its
 * storage capacity (ADR-0007, section 8), and, while the config check
 * `station_constraints.launch_power_check` is on, when its generation is below the draw of its
 * buildings other than the factories with the new rig away (ADR-0007, section 10). Rigs already out
 * are never stopped by either, and their cargo arrives in full.
 *
 * @param services Application services.
 * @param playerId Owner of the station.
 * @param input Asteroid to mine.
 * @param idempotency The idempotency key of the request, or `null`. A launch repeated with the same
 *   key sends no second rig: it answers with the stored snapshot of the first.
 * @returns The snapshot after the launch.
 * @throws MiningOperationError when the player has no station or no free rig, the asteroid is
 *   missing (`asteroid_not_found`), the player has never scanned it (`scan_required`, decision
 *   D18), it has no unreserved unit left (`asteroid_exhausted`), the
 *   station is over capacity (`storage_full`), or its power cannot carry the new rig
 *   (`insufficient_power`).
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
 * Recalls a mining rig of the player's station (`PATCH /v1/mining/operations/:operationId`) with
 * the recall command (`recallCommand`, `runMiningCommand`). The settle first ends every phase that
 * was due, so a rig past its arrival is recalled while mining, with the units it mined, however
 * late the worker is; the units it has not mined go back to the asteroid (ADR-0010).
 *
 * @param services Application services.
 * @param playerId Owner of the station.
 * @param input Operation to recall.
 * @param idempotency The idempotency key of the request, or `null`. A recall repeated with the same
 *   key answers with the stored snapshot of the first.
 * @returns The snapshot after the recall.
 * @throws MiningOperationError when the player has no station, the operation is not one of its
 *   active operations (also when it came home before the recall), is already returning, or its
 *   asteroid is gone.
 */
export function recallMiningOperationForPlayer(
  services: AppServices,
  playerId: string,
  input: RecallMiningOperationInput,
  idempotency: IdempotentRequest<StationSnapshotResponse> | null = null,
): Promise<StationSnapshotResponse> {
  return runMiningCommand(services, playerId, recallCommand(input.operationId), idempotency)
}
