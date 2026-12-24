import { and, eq, exists, isNull, or } from 'drizzle-orm'
import type { Database, Tx } from '../db/client.js'
import { asteroid, miningOperations } from '../db/schema.js'

/**
 * The asteroids that the map shows and that a player may scan: those not depleted, and a depleted
 * one while an operation on it is active. A launch depletes an asteroid at once when it reserves
 * its last units (ADR-0010), and the rig's target must stay on the map for the whole trip. Uses the
 * partial index `mining_operations_active_asteroid_idx`.
 */
export function isOnMap(db: Database | Tx) {
  return or(
    eq(asteroid.isDepleted, false),
    exists(
      db
        .select({ id: miningOperations.id })
        .from(miningOperations)
        .where(
          and(eq(miningOperations.asteroidId, asteroid.id), isNull(miningOperations.completedAt)),
        ),
    ),
  )
}
