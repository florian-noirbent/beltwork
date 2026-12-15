import type { StationSnapshotResponse } from '@beltwork/contracts'
import {
  findBuiltStationBuilding,
  isLaunchUnderpowered,
  isStationOverCapacity,
  launchMiningOperation,
  miningRecallRefusal,
  miningRigCapacityForLevel,
  recallMiningOperation,
  type MiningOperation,
  type MiningTransition,
  type StationState,
} from '@beltwork/domain'
import { randomUUID } from 'node:crypto'
import {
  settleStationOfPlayerIdempotently,
  type IdempotentRequest,
} from '../application/idempotent-command.js'
import type { Tx } from '../db/client.js'
import { lockMiningOperationRow } from '../db/row-locks.js'
import { ApiError } from '../errors/api-error.js'
import {
  insertMiningOperation,
  loadMiningAsteroid,
  loadMiningOperation,
  loadScannedRemainingUnits,
  saveMiningTransition,
  type MiningStation,
} from '../infra/mining-operations.js'
import { MINING_DOCKS_BUILDING_ID, type MiningDockRigConfig } from './mining-config.service.js'
import { toMiningJournalRecord } from './mining-journal.js'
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
 * Rigs of a station: the rig slots of its mining docks at their level, and 0 without docks or
 * while they are under construction.
 *
 * @param station The settled station.
 * @param rigConfig Rig settings, for the rig slot scaling.
 * @returns The number of rigs.
 */
function miningRigCapacityOf(station: StationState, rigConfig: MiningDockRigConfig): number {
  const miningDocks = findBuiltStationBuilding(station, MINING_DOCKS_BUILDING_ID)
  return miningDocks ? miningRigCapacityForLevel(miningDocks.level, rigConfig.rigSlotScaling) : 0
}

/**
 * Saves a transition of a mining operation (`saveMiningTransition`) and appends its journal
 * entries to the player's journal. The mining command and the mining event handlers call it after
 * the domain transition: they load, call the domain and save through this one function.
 *
 * @param services Application services, for the journal and the catalog.
 * @param tx Transaction that holds the station lock and the operation's row lock.
 * @param station Station of the operation.
 * @param before The operation as loaded.
 * @param transition What the domain returned.
 * @param at Instant of the transition.
 */
export async function applyMiningTransition(
  services: AppServices,
  tx: Tx,
  station: MiningStation,
  before: MiningOperation,
  transition: MiningTransition,
  at: Date,
): Promise<void> {
  await saveMiningTransition(tx, station, before, transition, at)
  await services.stationJournal.append(
    tx,
    station,
    transition.journal.map((entry) => toMiningJournalRecord(entry, services.catalog)),
  )
}

/**
 * Launches a mining rig from the player's station (`POST /v1/mining/operations`). The station is
 * settled at the clock time first, under its lock, and the launch runs in the same transaction at
 * the settle instant: it locks the asteroid (after the station, in the lock order of ADR-0003,
 * section 5), loads what `launchMiningOperation` needs, calls it, and stores the new operation
 * with the haul it reserved on the asteroid and its arrival event (ADR-0010). Two stations that
 * launch at one asteroid at once queue on the asteroid's lock, so the second reserves from what
 * the first left. Mining is not part of the station simulation until roadmap item `P5-09`. A
 * refused launch rolls the settle back with it. The launch is refused while the settled station
 * is over its storage capacity (ADR-0007, section 8), and, while the config check
 * `station_constraints.launch_power_check` is on, when its generation is below the draw of its
 * buildings other than the factories with the new rig away (ADR-0007, section 10). Rigs already out
 * are never stopped by either, and their cargo arrives in full.
 *
 * @param services Application services.
 * @param playerId Owner of the station.
 * @param input Asteroid to mine.
 * @param idempotency The idempotency key of the request, or `null`. A launch repeated with the same
 *   key sends no second rig: it answers with the stored snapshot of the first
 *   (`settleStationOfPlayerIdempotently`).
 * @returns The snapshot after the launch.
 * @throws MiningOperationError when the player has no station or no free rig, the asteroid is
 *   missing (`asteroid_not_found`), it has no unreserved unit left (`asteroid_exhausted`), the
 *   station is over capacity (`storage_full`), or its power cannot carry the new rig
 *   (`insufficient_power`).
 */
export async function startMiningOperationForPlayer(
  services: AppServices,
  playerId: string,
  input: StartMiningOperationInput,
  idempotency: IdempotentRequest<StationSnapshotResponse> | null = null,
): Promise<StationSnapshotResponse> {
  const rigConfig = services.miningDockRig

  const snapshot = await settleStationOfPlayerIdempotently(
    idempotentSettleDeps(services),
    { playerId, effectiveAt: services.clock.now().getTime(), trigger: 'command', idempotency },
    async (tx, { state: station }) => {
      const asteroidRow = await loadMiningAsteroid(tx, input.asteroidId, { lock: true })
      const launch = launchMiningOperation({
        id: randomUUID(),
        at: station.lastSimulatedAt,
        rig: rigConfig,
        rigSlots: miningRigCapacityOf(station, rigConfig),
        activeOperations: station.miningRigsAway,
        stationPosition: station.position,
        asteroid: asteroidRow,
        estimatedAsteroidRemainingUnits: asteroidRow
          ? await loadScannedRemainingUnits(tx, playerId, asteroidRow.id)
          : null,
        stationOverCapacity: isStationOverCapacity(station, services.stationRules),
        launchUnderpowered: isLaunchUnderpowered(station, services.stationRules),
      })
      if (!launch.ok) {
        throw new MiningOperationError(launch.refusal.code)
      }

      await insertMiningOperation(tx, station, launch.transition)
      // The launch writes no row of the station aggregate, so the settled state is current.
      return readStationSnapshot(services, tx, station)
    },
  )

  if (!snapshot) {
    throw new MiningOperationError('station_not_found')
  }
  return snapshot
}

/**
 * Recalls a mining rig of the player's station (`PATCH /v1/mining/operations/:operationId`). The
 * station is settled at the clock time first, under its lock, and the recall runs in the same
 * transaction at the settle instant: it locks the operation and then the asteroid (the lock order
 * of ADR-0003, section 5), loads them, calls `recallMiningOperation` and saves the transition,
 * which gives the units the rig has not mined back to the asteroid (ADR-0010). A refused recall
 * rolls the settle back with it.
 *
 * @param services Application services.
 * @param playerId Owner of the station.
 * @param input Operation to recall.
 * @param idempotency The idempotency key of the request, or `null`. A recall repeated with the same
 *   key answers with the stored snapshot of the first (`settleStationOfPlayerIdempotently`).
 * @returns The snapshot after the recall.
 * @throws MiningOperationError when the player has no station, the operation is not one of its
 *   active operations, is already returning, or its asteroid is gone.
 */
export async function recallMiningOperationForPlayer(
  services: AppServices,
  playerId: string,
  input: RecallMiningOperationInput,
  idempotency: IdempotentRequest<StationSnapshotResponse> | null = null,
): Promise<StationSnapshotResponse> {
  const snapshot = await settleStationOfPlayerIdempotently(
    idempotentSettleDeps(services),
    { playerId, effectiveAt: services.clock.now().getTime(), trigger: 'command', idempotency },
    async (tx, { state: station }) => {
      const at = station.lastSimulatedAt
      await lockMiningOperationRow(tx, input.operationId, station.id)
      const operation = await loadMiningOperation(tx, station.id, input.operationId)
      if (!operation || operation.completedAt !== null) {
        throw new MiningOperationError('operation_not_found')
      }
      const refusal = miningRecallRefusal(operation)
      if (refusal) {
        throw new MiningOperationError(refusal.code)
      }

      const asteroidRow = await loadMiningAsteroid(tx, operation.asteroidId, { lock: true })
      if (!asteroidRow) {
        throw new MiningOperationError('asteroid_not_found')
      }

      const recall = recallMiningOperation(operation, services.miningDockRig, {
        at,
        asteroidRemainingUnits: asteroidRow.remainingUnits,
        instantRecallWindowMs: IMMEDIATE_OUTBOUND_RECALL_WINDOW_MS,
      })
      if (!recall.ok) {
        throw new MiningOperationError(recall.refusal.code)
      }

      await applyMiningTransition(services, tx, station, operation, recall.transition, new Date(at))
      // The recall writes no row of the station aggregate, so the settled state is current.
      return readStationSnapshot(services, tx, station)
    },
  )

  if (!snapshot) {
    throw new MiningOperationError('station_not_found')
  }
  return snapshot
}
