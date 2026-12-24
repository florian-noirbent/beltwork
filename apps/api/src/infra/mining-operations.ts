import type { AsteroidUnitsChange, Point } from '@beltwork/domain'
import { and, eq, sql } from 'drizzle-orm'
import type { Tx } from '../db/client.js'
import { lockAsteroidRow } from '../db/row-locks.js'
import { asteroid, scannedAsteroids } from '../db/schema.js'

/**
 * The asteroid and the player's scan of it, which only the launch and the recall change (ADR-0010).
 */

type MiningAsteroidRow = {
  readonly id: string
  readonly templateId: string
  readonly position: Point
  readonly remainingUnits: number
  readonly isDepleted: boolean
}

/**
 * With `lock`, it first takes the asteroid's row lock, which comes after the station lock
 * (ADR-0003, section 5).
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
 * Writes the asteroid's units and the player's scan of it. Other transactions write both rows, so
 * their times never move back. The caller holds the asteroid's row lock.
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
