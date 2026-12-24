import { eq, isNull, or, sql } from 'drizzle-orm'
import type { Database, Tx } from '../db/client.js'
import { asteroid, miningOperations } from '../db/schema.js'

/**
 * The asteroids that the map shows and that a player may scan: those not depleted, and a depleted
 * one while an operation on it is active. A launch depletes an asteroid at once when it reserves
 * its last units (ADR-0010), and the rig's target must stay on the map for the whole trip.
 *
 * The active targets are read once into an array, not with a correlated `exists`, so that
 * PostgreSQL uses its indexes and never reads the other depleted rows.
 */
export function isOnMap(db: Database | Tx) {
  const activeTargets = db
    .select({ asteroidId: miningOperations.asteroidId })
    .from(miningOperations)
    .where(isNull(miningOperations.completedAt))
  return or(eq(asteroid.isDepleted, false), sql`${asteroid.id} = any(array${activeTargets})`)
}
