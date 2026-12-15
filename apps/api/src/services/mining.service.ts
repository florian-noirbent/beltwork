import type { StationSnapshotResponse } from '@beltwork/contracts'
import {
  distanceUnits,
  findStationBuilding,
  minedQuantityByElapsedMs,
  miningRigCapacityForLevel,
  travelDurationMs,
  type StationState,
} from '@beltwork/domain'
import { and, eq, isNull, sql } from 'drizzle-orm'
import {
  settleStationOfPlayerIdempotently,
  type IdempotentRequest,
} from '../application/idempotent-command.js'
import { asteroid, domainEvents, miningOperations, scannedAsteroids } from '../db/schema.js'
import type { Tx } from '../db/client.js'
import { lockAsteroidRow, lockMiningOperationRow } from '../db/row-locks.js'
import { ApiError } from '../errors/api-error.js'
import { MINING_DOCKS_BUILDING_ID, type MiningDockRigConfig } from './mining-config.service.js'
import { readStationSnapshot } from './station.service.js'
import { idempotentSettleDeps } from './station-settlement.js'
import { stationEventScope } from './domain-events/event-scope.js'
import type { AppServices } from '../types/api.js'

export const STATION_MINING_RIG_ARRIVED_EVENT_TYPE = 'station.mining.rig.arrived.v1'
export const STATION_MINING_COMPLETED_EVENT_TYPE = 'station.mining.completed.v1'
export const STATION_MINING_RIG_RETURNED_EVENT_TYPE = 'station.mining.rig.returned.v1'
export const IMMEDIATE_OUTBOUND_RECALL_WINDOW_MS = 10_000

/** Failure of a mining command, answered by the error handler with its code. */
export class MiningOperationError extends ApiError<
  | 'station_not_found'
  | 'asteroid_not_found'
  | 'operation_not_found'
  | 'operation_not_recallable'
  | 'no_available_mining_rig'
> {}

type StartMiningOperationInput = {
  asteroidId: string
}

type RecallMiningOperationInput = {
  operationId: string
}

function eventIdempotencyKey(eventType: string, operationId: string, phaseStartedAtIso: string) {
  return `${eventType}:${operationId}:${phaseStartedAtIso}`
}

async function upsertScannedAsteroidSnapshot(
  tx: Tx,
  input: {
    playerId: string
    asteroidId: string
    remainingUnits: number
    now: Date
  },
): Promise<void> {
  await tx
    .insert(scannedAsteroids)
    .values({
      playerId: input.playerId,
      asteroidId: input.asteroidId,
      remainingUnits: input.remainingUnits,
      scannedAt: input.now,
      updatedAt: input.now,
    })
    .onConflictDoUpdate({
      target: [scannedAsteroids.playerId, scannedAsteroids.asteroidId],
      set: {
        remainingUnits: input.remainingUnits,
        scannedAt: input.now,
        updatedAt: input.now,
      },
    })
}

/**
 * Rigs of a station: the rig slots of its mining docks at their level, and 0 without docks.
 *
 * @param station The settled station.
 * @param rigConfig Rig settings, for the rig slot scaling.
 * @returns The number of rigs.
 */
function miningRigCapacityOf(station: StationState, rigConfig: MiningDockRigConfig): number {
  const miningDocks = findStationBuilding(station, MINING_DOCKS_BUILDING_ID)
  return miningDocks ? miningRigCapacityForLevel(miningDocks.level, rigConfig.rigSlotScaling) : 0
}

/**
 * Launches a mining rig from the player's station (`POST /v1/mining/operations`). The station is
 * settled at the clock time first, under its lock, and the launch runs in the same transaction at
 * the settle instant, with direct writes: mining is not part of the station simulation until
 * roadmap item `P5-09`. A refused launch rolls the settle back with it.
 *
 * @param services Application services.
 * @param playerId Owner of the station.
 * @param input Asteroid to mine.
 * @param idempotency The idempotency key of the request, or `null`. A launch repeated with the same
 *   key sends no second rig: it answers with the stored snapshot of the first
 *   (`settleStationOfPlayerIdempotently`).
 * @returns The snapshot after the launch.
 * @throws MiningOperationError when the player has no station, no free rig, or the asteroid is
 *   missing or depleted.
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
      const now = new Date(station.lastSimulatedAt)
      const capacity = miningRigCapacityOf(station, rigConfig)
      if (capacity <= 0) {
        throw new MiningOperationError('no_available_mining_rig')
      }

      const [activeOps] = await tx
        .select({
          count: sql<number>`count(*)::integer`,
        })
        .from(miningOperations)
        .where(
          and(eq(miningOperations.stationId, station.id), isNull(miningOperations.completedAt)),
        )
        .limit(1)

      if ((activeOps?.count ?? 0) >= capacity) {
        throw new MiningOperationError('no_available_mining_rig')
      }

      const [asteroidRow] = await tx
        .select({
          id: asteroid.id,
          x: asteroid.x,
          y: asteroid.y,
        })
        .from(asteroid)
        .where(and(eq(asteroid.id, input.asteroidId), eq(asteroid.isDepleted, false)))
        .limit(1)

      if (!asteroidRow) {
        throw new MiningOperationError('asteroid_not_found')
      }

      const [scanRow] = await tx
        .select({
          remainingUnits: scannedAsteroids.remainingUnits,
        })
        .from(scannedAsteroids)
        .where(
          and(
            eq(scannedAsteroids.playerId, playerId),
            eq(scannedAsteroids.asteroidId, asteroidRow.id),
          ),
        )
        .limit(1)

      const outboundDurationMs = travelDurationMs(
        distanceUnits(station.position, asteroidRow),
        rigConfig.moveSpeedUnitsPerMin,
      )
      const phaseFinishAt = new Date(now.getTime() + outboundDurationMs)

      const [createdOperation] = await tx
        .insert(miningOperations)
        .values({
          stationId: station.id,
          asteroidId: asteroidRow.id,
          status: 'flying_to_destination',
          startedAt: now,
          phaseStartedAt: now,
          phaseFinishAt,
          dueAt: phaseFinishAt,
          cargoCapacity: rigConfig.cargoUnits,
          quantity: 0,
          quantityTarget: 0,
          estimatedAsteroidRemainingUnits: scanRow?.remainingUnits ?? null,
          asteroidRemainingUnitsAtMiningStart: null,
        })
        .returning({
          id: miningOperations.id,
          phaseStartedAt: miningOperations.phaseStartedAt,
        })

      if (!createdOperation) {
        throw new Error('failed_to_create_mining_operation')
      }

      const phaseStartedAtIso = createdOperation.phaseStartedAt.toISOString()
      await tx.insert(domainEvents).values({
        ...stationEventScope(station.id),
        eventType: STATION_MINING_RIG_ARRIVED_EVENT_TYPE,
        payloadJson: {
          operation_id: createdOperation.id,
          phase_started_at: phaseStartedAtIso,
        },
        idempotencyKey: eventIdempotencyKey(
          STATION_MINING_RIG_ARRIVED_EVENT_TYPE,
          createdOperation.id,
          phaseStartedAtIso,
        ),
        dueAt: phaseFinishAt,
      })

      // The launch writes no row of the station aggregate, so the settled state is current.
      return readStationSnapshot(services, tx, station)
    },
  )

  if (!snapshot) {
    throw new MiningOperationError('station_not_found')
  }
  return snapshot
}

async function decrementAsteroidRemainingUnits(
  tx: Tx,
  asteroidId: string,
  deltaQuantity: number,
  now: Date,
): Promise<{ appliedDelta: number; remainingUnits: number | null }> {
  if (deltaQuantity <= 0) {
    return { appliedDelta: 0, remainingUnits: null }
  }

  await lockAsteroidRow(tx, asteroidId)

  const [asteroidRow] = await tx
    .select({
      remainingUnits: asteroid.remainingUnits,
    })
    .from(asteroid)
    .where(eq(asteroid.id, asteroidId))
    .limit(1)

  if (!asteroidRow) {
    return { appliedDelta: 0, remainingUnits: null }
  }

  const appliedDelta = Math.max(0, Math.min(deltaQuantity, asteroidRow.remainingUnits))
  const nextRemainingUnits = asteroidRow.remainingUnits - appliedDelta

  if (appliedDelta > 0) {
    await tx
      .update(asteroid)
      .set({
        remainingUnits: nextRemainingUnits,
        isDepleted: nextRemainingUnits <= 0,
        updatedAt: now,
      })
      .where(eq(asteroid.id, asteroidId))
  }

  return { appliedDelta, remainingUnits: nextRemainingUnits }
}

/**
 * Recalls a mining rig of the player's station (`PATCH /v1/mining/operations/:operationId`). The
 * station is settled at the clock time first, under its lock, and the recall runs in the same
 * transaction at the settle instant, with direct writes, after it locks the operation and, when
 * it takes mined units, the asteroid (the lock order of ADR-0003, section 5). A refused recall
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
  const rigConfig = services.miningDockRig

  const snapshot = await settleStationOfPlayerIdempotently(
    idempotentSettleDeps(services),
    { playerId, effectiveAt: services.clock.now().getTime(), trigger: 'command', idempotency },
    async (tx, { state: station }) => {
      const now = new Date(station.lastSimulatedAt)
      await lockMiningOperationRow(tx, input.operationId, station.id)

      const [operationRow] = await tx
        .select({
          id: miningOperations.id,
          asteroidId: miningOperations.asteroidId,
          status: miningOperations.status,
          phaseStartedAt: miningOperations.phaseStartedAt,
          phaseFinishAt: miningOperations.phaseFinishAt,
          quantity: miningOperations.quantity,
          quantityTarget: miningOperations.quantityTarget,
        })
        .from(miningOperations)
        .where(
          and(
            eq(miningOperations.id, input.operationId),
            eq(miningOperations.stationId, station.id),
            isNull(miningOperations.completedAt),
          ),
        )
        .limit(1)

      if (!operationRow) {
        throw new MiningOperationError('operation_not_found')
      }

      if (operationRow.status === 'returning') {
        throw new MiningOperationError('operation_not_recallable')
      }

      const [asteroidRow] = await tx
        .select({
          id: asteroid.id,
          x: asteroid.x,
          y: asteroid.y,
        })
        .from(asteroid)
        .where(eq(asteroid.id, operationRow.asteroidId))
        .limit(1)

      if (!asteroidRow) {
        throw new MiningOperationError('asteroid_not_found')
      }

      let nextQuantity = operationRow.quantity
      if (operationRow.status === 'mining') {
        const elapsedMs = Math.max(0, now.getTime() - operationRow.phaseStartedAt.getTime())
        const minedByElapsed = minedQuantityByElapsedMs(
          elapsedMs,
          operationRow.quantityTarget,
          rigConfig.miningSpeedUnitsPerMin,
        )
        const desiredQuantity = Math.max(operationRow.quantity, minedByElapsed)
        const delta = desiredQuantity - operationRow.quantity
        const decrementResult = await decrementAsteroidRemainingUnits(
          tx,
          operationRow.asteroidId,
          delta,
          now,
        )
        nextQuantity = operationRow.quantity + decrementResult.appliedDelta

        if (decrementResult.remainingUnits !== null && decrementResult.appliedDelta > 0) {
          await upsertScannedAsteroidSnapshot(tx, {
            playerId: station.playerId,
            asteroidId: operationRow.asteroidId,
            remainingUnits: decrementResult.remainingUnits,
            now,
          })
        }
      }

      const fullTravelDurationMs = travelDurationMs(
        distanceUnits(station.position, asteroidRow),
        rigConfig.moveSpeedUnitsPerMin,
      )

      let returnDurationMs = fullTravelDurationMs
      if (operationRow.status === 'flying_to_destination') {
        const elapsedSinceDepartureMs = Math.max(
          0,
          now.getTime() - operationRow.phaseStartedAt.getTime(),
        )
        if (elapsedSinceDepartureMs <= IMMEDIATE_OUTBOUND_RECALL_WINDOW_MS) {
          await tx
            .update(miningOperations)
            .set({
              status: 'returning',
              quantity: nextQuantity,
              completedAt: now,
              phaseStartedAt: now,
              phaseFinishAt: now,
              dueAt: null,
              updatedAt: now,
            })
            .where(eq(miningOperations.id, operationRow.id))

          const outboundPhaseStartedAtIso = operationRow.phaseStartedAt.toISOString()
          const outboundArrivalIdempotencyKey = eventIdempotencyKey(
            STATION_MINING_RIG_ARRIVED_EVENT_TYPE,
            operationRow.id,
            outboundPhaseStartedAtIso,
          )

          await tx
            .delete(domainEvents)
            .where(
              and(
                eq(domainEvents.stationId, station.id),
                eq(domainEvents.eventType, STATION_MINING_RIG_ARRIVED_EVENT_TYPE),
                eq(domainEvents.idempotencyKey, outboundArrivalIdempotencyKey),
              ),
            )

          return readStationSnapshot(services, tx, station)
        }

        const outboundTravelDurationMs = operationRow.phaseFinishAt
          ? Math.max(
              0,
              operationRow.phaseFinishAt.getTime() - operationRow.phaseStartedAt.getTime(),
            )
          : fullTravelDurationMs
        const maxOutboundTravelMs = Math.max(0, outboundTravelDurationMs)

        // Past the instant-recall window, return travel mirrors outbound elapsed travel time.
        returnDurationMs = Math.min(elapsedSinceDepartureMs, maxOutboundTravelMs)
      }

      const returnPhaseFinishAt = new Date(now.getTime() + returnDurationMs)

      await tx
        .update(miningOperations)
        .set({
          status: 'returning',
          quantity: nextQuantity,
          phaseStartedAt: now,
          phaseFinishAt: returnPhaseFinishAt,
          dueAt: returnPhaseFinishAt,
          updatedAt: now,
        })
        .where(eq(miningOperations.id, operationRow.id))

      const returnPhaseStartedAtIso = now.toISOString()
      await tx.insert(domainEvents).values({
        ...stationEventScope(station.id),
        eventType: STATION_MINING_RIG_RETURNED_EVENT_TYPE,
        payloadJson: {
          operation_id: operationRow.id,
          phase_started_at: returnPhaseStartedAtIso,
        },
        idempotencyKey: eventIdempotencyKey(
          STATION_MINING_RIG_RETURNED_EVENT_TYPE,
          operationRow.id,
          returnPhaseStartedAtIso,
        ),
        dueAt: returnPhaseFinishAt,
      })

      // The recall writes no row of the station aggregate, so the settled state is current.
      return readStationSnapshot(services, tx, station)
    },
  )

  if (!snapshot) {
    throw new MiningOperationError('station_not_found')
  }
  return snapshot
}
