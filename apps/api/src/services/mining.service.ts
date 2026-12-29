import type { StationSnapshotResponse } from '@beltwork/contracts'
import {
  cancelWaitingTrip,
  isMiningOperationActive,
  moveAsteroidUnits,
  orderMiningTrip,
  recallMiningOperation,
  replaceMiningOperation,
  type StationState,
} from '@beltwork/domain'
import { randomUUID } from 'node:crypto'
import {
  settleStationOfPlayerIdempotently,
  type IdempotentRequest,
} from '../application/idempotent-command.js'
import type { SettleStationRequest } from '../application/settle-station.js'
import type { Tx } from '../db/client.js'
import { ApiError } from '../errors/api-error.js'
import type { AppServices } from '../types/api.js'
import { readStationSnapshot } from './station.service.js'
import { idempotentSettleDeps } from './station-settlement.js'

/** Within this time after its launch, a recalled rig is home at once with nothing mined. */
export const IMMEDIATE_OUTBOUND_RECALL_WINDOW_MS = 10_000

class MiningOperationError extends ApiError<
  | 'station_not_found'
  | 'asteroid_not_found'
  | 'scan_required'
  | 'asteroid_exhausted'
  | 'asteroid_has_rig'
  | 'operation_not_found'
  | 'operation_not_recallable'
  | 'no_available_mining_rig'
  | 'vip_required'
  | 'queue_item_not_found'
  | 'storage_full'
  | 'insufficient_power'
> {}

type StartMiningOperationInput = {
  asteroidId: string
  /** The player asked to queue the trip when no rig is free. */
  queue?: boolean
}

type RecallMiningOperationInput = {
  operationId: string
}

/** A command, and the asteroids whose units it may move. */
type MiningCommand = Required<Pick<SettleStationRequest<Tx>, 'command' | 'asteroidIds'>>

function launchCommand(
  services: AppServices,
  { asteroidId, queue = false }: StartMiningOperationInput,
): MiningCommand {
  return {
    asteroidIds: () => [asteroidId],
    command: (station, at) => {
      const order = { id: randomUUID(), asteroidId, queue }
      const result = orderMiningTrip(station, at, order, services.stationRules)
      if (!result.ok) {
        throw new MiningOperationError(result.refusal.code)
      }
      return result.state
    },
  }
}

/** A rig that is home at once takes a waiting trip, so the recall also locks their asteroids. */
function recallCommand(operationId: string): MiningCommand {
  const find = (station: StationState) =>
    station.miningOperations.find(
      (operation) => operation.id === operationId && isMiningOperationActive(operation),
    )
  return {
    asteroidIds: (station) => {
      const operation = find(station)
      return operation === undefined
        ? []
        : [operation, ...station.waitingTrips].map((trip) => trip.asteroidId)
    },
    command: (station, at) => {
      const operation = find(station)
      if (!operation) {
        throw new MiningOperationError('operation_not_found')
      }
      const asteroid = station.asteroids.get(operation.asteroidId)
      const recall = recallMiningOperation(operation, {
        at,
        asteroidRemainingUnits: asteroid?.remainingUnits ?? 0,
        instantRecallWindowMs: IMMEDIATE_OUTBOUND_RECALL_WINDOW_MS,
      })
      if (!recall.ok) {
        throw new MiningOperationError(recall.refusal.code)
      }
      if (!asteroid) {
        throw new MiningOperationError('asteroid_not_found')
      }
      return moveAsteroidUnits(
        replaceMiningOperation(station, recall.transition.operation),
        recall.transition,
        at,
      )
    },
  }
}

function cancelTripCommand(tripId: string): MiningCommand {
  return {
    asteroidIds: () => [],
    command: (station) => {
      const without = cancelWaitingTrip(station, tripId)
      if (without === null) {
        throw new MiningOperationError('queue_item_not_found')
      }
      return without
    },
  }
}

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
      ...command,
      idempotency,
    },
    (tx, settled) => readStationSnapshot(services, tx, settled),
  )

  if (!snapshot) {
    throw new MiningOperationError('station_not_found')
  }
  return snapshot
}

/**
 * The launch reserves its haul on the asteroid (ADR-0010). Two stations that launch at one asteroid
 * queue on its lock, so the second reserves from what the first left; the rig that arrives while the
 * other mines turns back (ADR-0017). The trip of a VIP whose rigs
 * are all out waits instead.
 */
export function startMiningOperationForPlayer(
  services: AppServices,
  playerId: string,
  input: StartMiningOperationInput,
  idempotency: IdempotentRequest<StationSnapshotResponse> | null = null,
): Promise<StationSnapshotResponse> {
  return runMiningCommand(services, playerId, launchCommand(services, input), idempotency)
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

/** Takes a trip that has not started out of the queue. It reserved nothing. */
export function cancelWaitingTripForPlayer(
  services: AppServices,
  playerId: string,
  tripId: string,
  idempotency: IdempotentRequest<StationSnapshotResponse> | null = null,
): Promise<StationSnapshotResponse> {
  return runMiningCommand(services, playerId, cancelTripCommand(tripId), idempotency)
}
