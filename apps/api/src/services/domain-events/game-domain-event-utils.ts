import { and, eq, isNull, sql } from 'drizzle-orm'
import {
  asteroid,
  domainEvents,
  miningOperations,
  scannedAsteroids,
  stationInventory,
  stations,
} from '../../db/schema.js'
import type { Tx } from '../../db/client.js'
import { travelDurationMs, type MiningDockRigConfig } from '../mining-config.service.js'
import { STATION_MINING_RIG_RETURNED_EVENT_TYPE } from '../mining.service.js'

export function sameTimestamp(left: Date, right: Date): boolean {
  return left.getTime() === right.getTime()
}

export function miningEventIdempotencyKey(
  eventType: string,
  operationId: string,
  phaseStartedAtIso: string,
) {
  return `${eventType}:${operationId}:${phaseStartedAtIso}`
}

export function distanceUnits(
  stationX: number,
  stationY: number,
  asteroidX: number,
  asteroidY: number,
): number {
  return Math.hypot(asteroidX - stationX, asteroidY - stationY)
}

/**
 * Advances the station's simulation cursor to the instant an event took effect. The cursor never
 * moves back: the column becomes `greatest(last_simulated_at, effectiveAt)`, so an event processed
 * after the station was already brought to a later instant leaves it where it is. `updated_at`
 * follows the same rule.
 *
 * @param tx Transaction of the event handler.
 * @param stationId Station to advance.
 * @param effectiveAt The event's `due_at`.
 */
export async function touchStationSimulationTime(
  tx: Tx,
  stationId: string,
  effectiveAt: Date,
): Promise<void> {
  await tx
    .update(stations)
    .set({
      lastSimulatedAt: sql`greatest(${stations.lastSimulatedAt}, ${effectiveAt}::timestamptz)`,
      updatedAt: sql`greatest(${stations.updatedAt}, ${effectiveAt}::timestamptz)`,
    })
    .where(eq(stations.id, stationId))
}

export async function deleteDomainEvent(tx: Tx, eventId: string): Promise<void> {
  await tx.delete(domainEvents).where(eq(domainEvents.id, eventId))
}

export async function transitionToReturningAndEnqueue(
  tx: Tx,
  input: {
    /** Rig settings, for the return travel time. */
    rigConfig: MiningDockRigConfig
    operationId: string
    stationId: string
    stationX: number
    stationY: number
    asteroidX: number
    asteroidY: number
    /** Start of the return phase: the `effectiveAt` of the event that ends the previous phase. */
    effectiveAt: Date
    returnReason?:
      | 'cargo_full'
      | 'asteroid_depleted'
      | 'destination_occupied'
      | 'destination_depleted'
  },
): Promise<void> {
  const { rigConfig } = input
  const returnPhaseStartedAt = input.effectiveAt
  const returnDuration = travelDurationMs(
    distanceUnits(input.stationX, input.stationY, input.asteroidX, input.asteroidY),
    rigConfig.moveSpeedUnitsPerMin,
  )
  const returnPhaseFinishAt = new Date(returnPhaseStartedAt.getTime() + returnDuration)
  const returnPhaseStartedAtIso = returnPhaseStartedAt.toISOString()

  await tx
    .update(miningOperations)
    .set({
      status: 'returning',
      phaseStartedAt: returnPhaseStartedAt,
      phaseFinishAt: returnPhaseFinishAt,
      dueAt: returnPhaseFinishAt,
      updatedAt: input.effectiveAt,
    })
    .where(eq(miningOperations.id, input.operationId))

  await tx.insert(domainEvents).values({
    stationId: input.stationId,
    eventType: STATION_MINING_RIG_RETURNED_EVENT_TYPE,
    payloadJson: {
      operation_id: input.operationId,
      phase_started_at: returnPhaseStartedAtIso,
      ...(input.returnReason ? { return_reason: input.returnReason } : {}),
    },
    idempotencyKey: miningEventIdempotencyKey(
      STATION_MINING_RIG_RETURNED_EVENT_TYPE,
      input.operationId,
      returnPhaseStartedAtIso,
    ),
    dueAt: returnPhaseFinishAt,
  })
}

/**
 * Takes up to `deltaQuantity` units from an asteroid, under a row lock.
 *
 * @param tx Transaction of the event handler.
 * @param asteroidId Asteroid to mine.
 * @param deltaQuantity Units wanted.
 * @param effectiveAt The event's `due_at`. The asteroid is shared by every station, so its
 *   `updated_at` becomes `greatest(updated_at, effectiveAt)` and a late event never moves it back.
 * @returns Units taken, and the units left (`null` when nothing was taken or the row is gone).
 */
export async function decrementAsteroidRemainingUnits(
  tx: Tx,
  asteroidId: string,
  deltaQuantity: number,
  effectiveAt: Date,
): Promise<{ appliedDelta: number; remainingUnits: number | null }> {
  if (deltaQuantity <= 0) {
    return { appliedDelta: 0, remainingUnits: null }
  }

  await tx.execute(sql`select id from asteroid where id = ${asteroidId} for update`)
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
        updatedAt: sql`greatest(${asteroid.updatedAt}, ${effectiveAt}::timestamptz)`,
      })
      .where(eq(asteroid.id, asteroidId))
  }

  return { appliedDelta, remainingUnits: nextRemainingUnits }
}

/**
 * Records what a player's rig saw of an asteroid. `remainingUnits` is read from the asteroid row
 * when the handler runs, so it is never older than an earlier snapshot. The snapshot's times
 * therefore never move back either: on conflict they become `greatest(current, effectiveAt)`, and
 * a late event does not date fresh units earlier than a scan already recorded.
 *
 * @param tx Transaction of the event handler.
 * @param input Player, asteroid, units left and the event's `due_at` as `effectiveAt`.
 */
export async function upsertScannedAsteroidSnapshot(
  tx: Tx,
  input: {
    playerId: string
    asteroidId: string
    remainingUnits: number
    effectiveAt: Date
  },
): Promise<void> {
  await tx
    .insert(scannedAsteroids)
    .values({
      playerId: input.playerId,
      asteroidId: input.asteroidId,
      remainingUnits: input.remainingUnits,
      scannedAt: input.effectiveAt,
      updatedAt: input.effectiveAt,
    })
    .onConflictDoUpdate({
      target: [scannedAsteroids.playerId, scannedAsteroids.asteroidId],
      set: {
        remainingUnits: input.remainingUnits,
        scannedAt: sql`greatest(${scannedAsteroids.scannedAt}, ${input.effectiveAt}::timestamptz)`,
        updatedAt: sql`greatest(${scannedAsteroids.updatedAt}, ${input.effectiveAt}::timestamptz)`,
      },
    })
}

export function allocateResourceBreakdown(
  quantity: number,
  composition: Record<string, number>,
): Map<string, number> {
  if (quantity <= 0) {
    return new Map()
  }

  const entries = Object.entries(composition).filter(([, ratio]) => ratio > 0)
  if (entries.length === 0) {
    return new Map()
  }

  const totalRatio = entries.reduce((accumulator, [, ratio]) => accumulator + ratio, 0)
  if (totalRatio <= 0) {
    return new Map()
  }

  const allocations = entries.map(([resourceKey, ratio]) => {
    const exact = (quantity * ratio) / totalRatio
    const base = Math.floor(exact)
    return {
      resourceKey,
      base,
      remainder: exact - base,
    }
  })

  let unallocated = quantity - allocations.reduce((sum, item) => sum + item.base, 0)
  allocations.sort((left, right) => {
    if (right.remainder !== left.remainder) {
      return right.remainder - left.remainder
    }
    return left.resourceKey.localeCompare(right.resourceKey)
  })

  for (const item of allocations) {
    if (unallocated <= 0) {
      break
    }
    item.base += 1
    unallocated -= 1
  }

  return new Map(
    allocations.filter((item) => item.base > 0).map((item) => [item.resourceKey, item.base]),
  )
}

export async function isAsteroidOccupiedByMiningOperation(
  tx: Tx,
  asteroidId: string,
  excludedOperationId: string,
): Promise<boolean> {
  const [occupiedAsteroid] = await tx
    .select({
      id: miningOperations.id,
    })
    .from(miningOperations)
    .where(
      and(
        eq(miningOperations.asteroidId, asteroidId),
        isNull(miningOperations.completedAt),
        eq(miningOperations.status, 'mining'),
        sql`${miningOperations.id} <> ${excludedOperationId}`,
      ),
    )
    .limit(1)

  return Boolean(occupiedAsteroid)
}

/**
 * Adds resources to a station's inventory. A row's `updated_at` becomes
 * `greatest(updated_at, effectiveAt)`, like the station's own times.
 *
 * @param tx Transaction of the event handler.
 * @param input Station, amount per resource and the event's `due_at` as `effectiveAt`.
 */
export async function creditStationInventory(
  tx: Tx,
  input: {
    stationId: string
    allocations: Map<string, number>
    effectiveAt: Date
  },
): Promise<void> {
  for (const [resourceKey, amount] of input.allocations.entries()) {
    await tx
      .insert(stationInventory)
      .values({
        stationId: input.stationId,
        resourceKey,
        amount: String(amount),
        updatedAt: input.effectiveAt,
      })
      .onConflictDoUpdate({
        target: [stationInventory.stationId, stationInventory.resourceKey],
        set: {
          amount: sql`${stationInventory.amount} + ${String(amount)}`,
          updatedAt: sql`greatest(${stationInventory.updatedAt}, ${input.effectiveAt}::timestamptz)`,
        },
      })
  }
}
