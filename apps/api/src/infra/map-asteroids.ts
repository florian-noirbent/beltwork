import { eq, isNull, or, sql } from 'drizzle-orm'
import type { Database, Tx } from '../db/client.js'
import { asteroid, miningOperations } from '../db/schema.js'

/**
 * Condition that keeps the asteroids the map shows: those that are not depleted, and a depleted
 * one while an operation of any station on it is still active. `GET /v1/map` lists these
 * asteroids (`services/map.service.ts`) and `POST /v1/asteroids/:id/scan` scans only these
 * (`DrizzleAsteroidScans`), so a player can scan every asteroid they see and no other.
 *
 * A launch that reserves an asteroid's last units depletes it at once (ADR-0010), long before the
 * rig arrives. The asteroid stays on the map until no operation on it is active, so the rig's
 * target, its overlay and the panel with the recall button stay reachable for the whole trip, and
 * a recall that gives units back finds it in place. An operation is active until a settle of its
 * station records its return, so a depleted asteroid may stay a little after the rig is home,
 * until the station's wake event or a request settles it.
 *
 * The active targets are read once into an array, not with a correlated `exists`, so that
 * PostgreSQL combines `asteroid_depleted_template_idx` with the primary key and never reads the
 * other depleted rows.
 *
 * @param db The database or a transaction, for the subquery on the active operations.
 * @returns The condition on a row of `asteroid`.
 */
export function isOnMap(db: Database | Tx) {
  const activeTargets = db
    .select({ asteroidId: miningOperations.asteroidId })
    .from(miningOperations)
    .where(isNull(miningOperations.completedAt))
  return or(eq(asteroid.isDepleted, false), sql`${asteroid.id} = any(array${activeTargets})`)
}
