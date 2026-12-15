import type { AsteroidUnitsChange, Point } from '@beltwork/domain'
import { and, eq, sql } from 'drizzle-orm'
import type { Tx } from '../db/client.js'
import { lockAsteroidRow } from '../db/row-locks.js'
import { asteroid, scannedAsteroids } from '../db/schema.js'

/**
 * The shared rows of mining (roadmap items `P5-01`, `P5-08` and `P5-09`): the asteroid and the
 * player's scan of it, which only the launch and the recall read and write (ADR-0010). The
 * operations themselves are part of the station aggregate since `P5-09`: the station repository
 * loads and saves them, and the station simulation ends their phases. Nothing here decides an
 * outcome: the transitions of `@beltwork/domain` do.
 */

// The three event types below ended the phases of an operation before mining joined the station
// simulation (roadmap item `P5-09`). Nothing schedules them any more; rows of these types that are
// still queued are handled by settling their station at their due time. The journal keeps the
// first and the last as the event types of its arrival and return entries.

/** Event that ended the outbound flight, and journal event type of an arrival. */
export const STATION_MINING_RIG_ARRIVED_EVENT_TYPE = 'station.mining.rig.arrived.v1'
/** Event that ended the mining phase. */
export const STATION_MINING_COMPLETED_EVENT_TYPE = 'station.mining.completed.v1'
/** Event that ended the flight home, and journal event type of a return. */
export const STATION_MINING_RIG_RETURNED_EVENT_TYPE = 'station.mining.rig.returned.v1'

/** An asteroid row, as the mining commands read it. */
export type MiningAsteroidRow = {
  readonly id: string
  readonly templateId: string
  readonly position: Point
  readonly remainingUnits: number
  readonly isDepleted: boolean
}

/**
 * Reads an asteroid. With `lock`, it first takes the asteroid's row lock (`lockAsteroidRow`), which
 * comes after the station lock and any operation lock of the transaction (ADR-0003, section 5):
 * the launch and the recall, which decide from the units left and change them, take it, so a
 * second command at the same asteroid waits until the first one has committed and sees its
 * reservation or release.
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
 * Writes what a command moved between an asteroid and an operation (`AsteroidUnitsChange`): the
 * asteroid's units, depleted at zero and no longer depleted when a recall gives units back, and
 * the player's scan of it, which sees the units the command saw. Both rows are shared or read by
 * other transactions, so their times become `greatest(current, at)` and never move back. The
 * caller holds the asteroid's row lock.
 *
 * @param tx Transaction that holds the station lock and the asteroid's row lock.
 * @param playerId Owner of the station that launched or recalled, whose scan is written.
 * @param asteroidId Asteroid.
 * @param change What the command moved.
 * @param at Instant of the command.
 */
export async function saveAsteroidUnitsChange(
  tx: Tx,
  playerId: string,
  asteroidId: string,
  change: AsteroidUnitsChange,
  at: Date,
): Promise<void> {
  await tx
    .update(asteroid)
    .set({
      remainingUnits: change.remainingUnits,
      isDepleted: change.remainingUnits <= 0,
      updatedAt: sql`greatest(${asteroid.updatedAt}, ${at}::timestamptz)`,
    })
    .where(eq(asteroid.id, asteroidId))

  await tx
    .insert(scannedAsteroids)
    .values({
      playerId,
      asteroidId,
      remainingUnits: change.remainingUnits,
      scannedAt: at,
      updatedAt: at,
    })
    .onConflictDoUpdate({
      target: [scannedAsteroids.playerId, scannedAsteroids.asteroidId],
      set: {
        remainingUnits: change.remainingUnits,
        scannedAt: sql`greatest(${scannedAsteroids.scannedAt}, ${at}::timestamptz)`,
        updatedAt: sql`greatest(${scannedAsteroids.updatedAt}, ${at}::timestamptz)`,
      },
    })
}
