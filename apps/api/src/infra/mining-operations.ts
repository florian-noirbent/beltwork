import {
  assertMiningOperation,
  isMiningOperationActive,
  type AsteroidTake,
  type MiningOperation,
  type MiningPhase,
  type MiningReturnReason,
  type MiningTransition,
  type Point,
  type Quantity,
} from '@beltwork/domain'
import { and, eq, isNull, sql } from 'drizzle-orm'
import type { Tx } from '../db/client.js'
import { lockAsteroidRow } from '../db/row-locks.js'
import {
  asteroid,
  domainEvents,
  miningOperations,
  scannedAsteroids,
  stationInventory,
  stations,
} from '../db/schema.js'
import { stationEventScope } from '../services/domain-events/event-scope.js'

/**
 * The rows of mining (roadmap item `P5-01`): `mining_operations` read into the domain's
 * `MiningOperation` and written back after a transition, the deferred event that ends each phase,
 * and the asteroid, scan and inventory rows a transition changes. Nothing here decides an outcome:
 * the transitions of `@beltwork/domain` do, and the mining service and handlers load, call them and
 * save with these functions, in a transaction that holds the station lock.
 */

/** Event that ends the outbound flight (`arriveAtAsteroid`). */
export const STATION_MINING_RIG_ARRIVED_EVENT_TYPE = 'station.mining.rig.arrived.v1'
/** Event that ends the mining phase (`completeMining`). */
export const STATION_MINING_COMPLETED_EVENT_TYPE = 'station.mining.completed.v1'
/** Event that ends the flight home (`returnHome`). */
export const STATION_MINING_RIG_RETURNED_EVENT_TYPE = 'station.mining.rig.returned.v1'

/** The event type that ends each phase. */
const PHASE_END_EVENT_TYPES: Readonly<Record<MiningPhase, string>> = {
  flying_to_destination: STATION_MINING_RIG_ARRIVED_EVENT_TYPE,
  mining: STATION_MINING_COMPLETED_EVENT_TYPE,
  returning: STATION_MINING_RIG_RETURNED_EVENT_TYPE,
}

/** The station of an operation: its owner, for the scan rows, and its position. */
export type MiningStation = {
  readonly id: string
  readonly playerId: string
  readonly position: Point
}

/** An asteroid row, as the mining transitions read it. */
export type MiningAsteroidRow = {
  readonly id: string
  readonly templateId: string
  readonly position: Point
  readonly remainingUnits: number
  readonly isDepleted: boolean
}

type MiningOperationRow = typeof miningOperations.$inferSelect

/**
 * Idempotency key of the event that ends an operation's phase: one event per operation and phase
 * start.
 *
 * @param eventType Event type of the phase.
 * @param operationId Operation.
 * @param phaseStartedAt Start of the phase, in milliseconds since the epoch.
 * @returns `<event type>:<operation id>:<phase start in ISO 8601>`.
 */
export function miningEventIdempotencyKey(
  eventType: string,
  operationId: string,
  phaseStartedAt: number,
): string {
  return `${eventType}:${operationId}:${new Date(phaseStartedAt).toISOString()}`
}

/**
 * Turns a `mining_operations` row into an operation of the domain.
 *
 * @param row Stored operation.
 * @returns The operation, its invariants checked.
 * @throws DomainError `invalid_mining_operation` for a row that breaks one.
 */
function operationFromRow(row: MiningOperationRow): MiningOperation {
  const operation: MiningOperation = {
    id: row.id,
    asteroidId: row.asteroidId,
    phase: row.status as MiningPhase,
    startedAt: row.startedAt.getTime(),
    phaseStartedAt: row.phaseStartedAt.getTime(),
    phaseFinishAt: row.phaseFinishAt?.getTime() ?? null,
    completedAt: row.completedAt?.getTime() ?? null,
    cargoCapacity: row.cargoCapacity,
    quantity: row.quantity,
    quantityTarget: row.quantityTarget,
    estimatedAsteroidRemainingUnits: row.estimatedAsteroidRemainingUnits,
    asteroidRemainingUnitsAtMiningStart: row.asteroidRemainingUnitsAtMiningStart,
  }
  assertMiningOperation(operation)
  return operation
}

/**
 * The columns of an operation that a transition may change. `due_at` is the end of the phase
 * while the operation is active, and `null` once it is complete.
 */
function changingColumns(operation: MiningOperation) {
  return {
    status: operation.phase,
    phaseStartedAt: new Date(operation.phaseStartedAt),
    phaseFinishAt: operation.phaseFinishAt === null ? null : new Date(operation.phaseFinishAt),
    completedAt: operation.completedAt === null ? null : new Date(operation.completedAt),
    dueAt:
      isMiningOperationActive(operation) && operation.phaseFinishAt !== null
        ? new Date(operation.phaseFinishAt)
        : null,
    quantity: operation.quantity,
    quantityTarget: operation.quantityTarget,
    asteroidRemainingUnitsAtMiningStart: operation.asteroidRemainingUnitsAtMiningStart,
  }
}

/**
 * Reads one operation of a station, active or complete.
 *
 * @param tx Transaction that holds the station lock, and the operation's row lock
 *   (`lockMiningOperationRow`) when the caller changes it.
 * @param stationId Station the operation must belong to.
 * @param operationId Operation.
 * @returns The operation, or `null` when the station has no such operation.
 */
export async function loadMiningOperation(
  tx: Tx,
  stationId: string,
  operationId: string,
): Promise<MiningOperation | null> {
  const [row] = await tx
    .select()
    .from(miningOperations)
    .where(and(eq(miningOperations.id, operationId), eq(miningOperations.stationId, stationId)))
    .limit(1)
  return row ? operationFromRow(row) : null
}

/**
 * Counts the operations of a station that are still active.
 *
 * @param tx Transaction that holds the station lock.
 * @param stationId Station.
 * @returns The number of operations without a `completed_at`.
 */
export async function countActiveMiningOperations(tx: Tx, stationId: string): Promise<number> {
  const [row] = await tx
    .select({ count: sql<number>`count(*)::integer` })
    .from(miningOperations)
    .where(and(eq(miningOperations.stationId, stationId), isNull(miningOperations.completedAt)))
  return row?.count ?? 0
}

/**
 * Reads a station's owner and position.
 *
 * @param tx Transaction that holds the station lock.
 * @param stationId Station.
 * @returns The station, or `null` when it does not exist.
 */
export async function loadMiningStation(tx: Tx, stationId: string): Promise<MiningStation | null> {
  const [row] = await tx
    .select({ id: stations.id, playerId: stations.playerId, x: stations.x, y: stations.y })
    .from(stations)
    .where(eq(stations.id, stationId))
    .limit(1)
  return row ? { id: row.id, playerId: row.playerId, position: { x: row.x, y: row.y } } : null
}

/**
 * Reads an asteroid. With `lock`, it first takes the asteroid's row lock (`lockAsteroidRow`), which
 * comes after the station lock and any operation lock of the transaction (ADR-0003, section 5):
 * a caller that decides from the units left or from who mines the asteroid takes it, so a second
 * rig at the same asteroid waits until the first one has committed.
 *
 * @param tx Transaction of the caller.
 * @param asteroidId Asteroid.
 * @param options `lock` to take the row lock first.
 * @returns The asteroid, or `null` when it does not exist.
 */
export async function loadMiningAsteroid(
  tx: Tx,
  asteroidId: string,
  options: { readonly lock: boolean },
): Promise<MiningAsteroidRow | null> {
  if (options.lock) {
    await lockAsteroidRow(tx, asteroidId)
  }
  const [row] = await tx
    .select({
      id: asteroid.id,
      templateId: asteroid.templateId,
      x: asteroid.x,
      y: asteroid.y,
      remainingUnits: asteroid.remainingUnits,
      isDepleted: asteroid.isDepleted,
    })
    .from(asteroid)
    .where(eq(asteroid.id, asteroidId))
    .limit(1)
  return row
    ? {
        id: row.id,
        templateId: row.templateId,
        position: { x: row.x, y: row.y },
        remainingUnits: row.remainingUnits,
        isDepleted: row.isDepleted,
      }
    : null
}

/**
 * Checks whether another active operation is mining an asteroid.
 *
 * @param tx Transaction that holds the asteroid's row lock.
 * @param asteroidId Asteroid.
 * @param excludedOperationId The operation that asks.
 * @returns `true` when another operation is in phase `mining` there.
 */
export async function isAsteroidBeingMined(
  tx: Tx,
  asteroidId: string,
  excludedOperationId: string,
): Promise<boolean> {
  const [row] = await tx
    .select({ id: miningOperations.id })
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
  return Boolean(row)
}

/**
 * Reads the units of an asteroid that the player's last scan saw.
 *
 * @param tx Transaction of the caller.
 * @param playerId Player.
 * @param asteroidId Asteroid.
 * @returns The units of the scan, or `null` when the player never scanned it.
 */
export async function loadScannedRemainingUnits(
  tx: Tx,
  playerId: string,
  asteroidId: string,
): Promise<number | null> {
  const [row] = await tx
    .select({ remainingUnits: scannedAsteroids.remainingUnits })
    .from(scannedAsteroids)
    .where(
      and(eq(scannedAsteroids.playerId, playerId), eq(scannedAsteroids.asteroidId, asteroidId)),
    )
    .limit(1)
  return row?.remainingUnits ?? null
}

/**
 * Queues the event that ends the operation's current phase, due at its `phaseFinishAt`.
 *
 * @param tx Transaction that holds the station lock.
 * @param stationId Station of the operation.
 * @param operation An active operation that has a `phaseFinishAt`.
 * @param returnReason Why the rig flies home, carried by the payload of a return event.
 */
async function schedulePhaseEnd(
  tx: Tx,
  stationId: string,
  operation: MiningOperation,
  returnReason: MiningReturnReason | null,
): Promise<void> {
  if (!isMiningOperationActive(operation) || operation.phaseFinishAt === null) {
    return
  }
  const eventType = PHASE_END_EVENT_TYPES[operation.phase]
  await tx.insert(domainEvents).values({
    ...stationEventScope(stationId),
    eventType,
    payloadJson: {
      operation_id: operation.id,
      phase_started_at: new Date(operation.phaseStartedAt).toISOString(),
      ...(returnReason === null ? {} : { return_reason: returnReason }),
    },
    idempotencyKey: miningEventIdempotencyKey(eventType, operation.id, operation.phaseStartedAt),
    dueAt: new Date(operation.phaseFinishAt),
  })
}

/**
 * Stores a new operation and queues the event that ends its first phase.
 *
 * @param tx Transaction that holds the station lock.
 * @param stationId Station that launched the operation.
 * @param operation The operation `launchMiningOperation` returned.
 */
export async function insertMiningOperation(
  tx: Tx,
  stationId: string,
  operation: MiningOperation,
): Promise<void> {
  const launchedAt = new Date(operation.startedAt)
  await tx.insert(miningOperations).values({
    id: operation.id,
    stationId,
    asteroidId: operation.asteroidId,
    startedAt: launchedAt,
    cargoCapacity: operation.cargoCapacity,
    estimatedAsteroidRemainingUnits: operation.estimatedAsteroidRemainingUnits,
    ...changingColumns(operation),
    createdAt: launchedAt,
    updatedAt: launchedAt,
  })
  await schedulePhaseEnd(tx, stationId, operation, null)
}

/**
 * Writes what a transition took from an asteroid: the asteroid's units, depleted at zero, and the
 * player's scan of it, which the rig saw. Both rows are shared or read by other transactions, so
 * their times become `greatest(current, at)` and a late event never moves them back. The caller
 * holds the asteroid's row lock.
 */
async function saveAsteroidTake(
  tx: Tx,
  station: MiningStation,
  asteroidId: string,
  take: AsteroidTake,
  at: Date,
): Promise<void> {
  await tx
    .update(asteroid)
    .set({
      remainingUnits: take.remainingUnits,
      isDepleted: take.remainingUnits <= 0,
      updatedAt: sql`greatest(${asteroid.updatedAt}, ${at}::timestamptz)`,
    })
    .where(eq(asteroid.id, asteroidId))

  await tx
    .insert(scannedAsteroids)
    .values({
      playerId: station.playerId,
      asteroidId,
      remainingUnits: take.remainingUnits,
      scannedAt: at,
      updatedAt: at,
    })
    .onConflictDoUpdate({
      target: [scannedAsteroids.playerId, scannedAsteroids.asteroidId],
      set: {
        remainingUnits: take.remainingUnits,
        scannedAt: sql`greatest(${scannedAsteroids.scannedAt}, ${at}::timestamptz)`,
        updatedAt: sql`greatest(${scannedAsteroids.updatedAt}, ${at}::timestamptz)`,
      },
    })
}

/**
 * Adds a rig's cargo to a station's inventory. A row's `updated_at` becomes
 * `greatest(updated_at, at)`, like the station's own times.
 */
async function creditStationInventory(
  tx: Tx,
  stationId: string,
  cargo: ReadonlyMap<string, Quantity>,
  at: Date,
): Promise<void> {
  for (const [resourceKey, amount] of cargo) {
    await tx
      .insert(stationInventory)
      .values({ stationId, resourceKey, amount, updatedAt: at })
      .onConflictDoUpdate({
        target: [stationInventory.stationId, stationInventory.resourceKey],
        set: {
          amount: sql`${stationInventory.amount} + ${amount}`,
          updatedAt: sql`greatest(${stationInventory.updatedAt}, ${at}::timestamptz)`,
        },
      })
  }
}

/**
 * Saves the rows of a transition, everything but the journal:
 *
 * 1. The operation row, with `updated_at` at the transition's instant.
 * 2. The asteroid and the player's scan, when the transition took units.
 * 3. The cargo, added to the station's inventory.
 * 4. When a new phase started (another phase, or a new start; a recall at the instant of the
 *    arrival changes only the phase), the event that ends it. When the operation completed, the event
 *    of the phase it left is deleted (a recall just after launch leaves an arrival event that
 *    would otherwise stay queued). An event of a phase that a recall cut short stays queued, and
 *    its handler drops it, since the operation's phase start no longer matches its payload.
 *
 * @param tx Transaction that holds the station lock, the operation's row lock and, when units
 *   were taken, the asteroid's row lock.
 * @param station Station of the operation.
 * @param before The operation as loaded.
 * @param transition What the domain returned. Its journal is not written here.
 * @param at Instant of the transition.
 */
export async function saveMiningTransition(
  tx: Tx,
  station: MiningStation,
  before: MiningOperation,
  transition: MiningTransition,
  at: Date,
): Promise<void> {
  const after = transition.operation
  await tx
    .update(miningOperations)
    .set({ ...changingColumns(after), updatedAt: at })
    .where(eq(miningOperations.id, after.id))

  if (transition.asteroidTake !== null) {
    await saveAsteroidTake(tx, station, after.asteroidId, transition.asteroidTake, at)
  }
  await creditStationInventory(tx, station.id, transition.cargo, at)

  if (after.phase !== before.phase || after.phaseStartedAt !== before.phaseStartedAt) {
    await schedulePhaseEnd(tx, station.id, after, transition.returnReason)
  }
  if (isMiningOperationActive(before) && !isMiningOperationActive(after)) {
    await tx
      .delete(domainEvents)
      .where(
        and(
          eq(domainEvents.stationId, station.id),
          eq(
            domainEvents.idempotencyKey,
            miningEventIdempotencyKey(
              PHASE_END_EVENT_TYPES[before.phase],
              before.id,
              before.phaseStartedAt,
            ),
          ),
        ),
      )
  }
}
