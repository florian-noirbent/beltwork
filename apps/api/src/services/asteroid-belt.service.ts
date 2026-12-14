import { eq, sql } from 'drizzle-orm'
import { AdvisoryLockKey, advisoryTransactionLock } from '../db/advisory-locks.js'
import { asteroid, stations } from '../db/schema.js'
import { buildAsteroidSpawnBatch, type AsteroidSpawnInput } from '../map/asteroid-spawn.js'
import { mapRules } from '../map/config.js'
import type { AppServices } from '../types/api.js'

/** What `topUpAsteroidBelt` needs: the database and the catalog. */
export type AsteroidBeltServices = Pick<AppServices, 'db' | 'catalog'>

/** Randomness of the new asteroids, injected by tests. Defaults are random. */
export type AsteroidBeltRandomness = Pick<AsteroidSpawnInput, 'random01' | 'createSeed'>

/** Outcome of `topUpAsteroidBelt`. */
export type AsteroidBeltReport = {
  /** `target_non_depleted_asteroids` of `gameconfig/map.json`. */
  target: number
  /** Asteroids that were not depleted before the top-up. */
  before: number
  /** Asteroids created by this top-up. */
  generated: number
}

/**
 * Brings the number of non-depleted asteroids up to `target_non_depleted_asteroids`: new
 * asteroids get a weighted template and a position that keeps the map spawn constraints from
 * stations and from every existing asteroid, depleted or not. Does nothing when the belt is at or
 * above target, so running it again changes nothing.
 *
 * Runs in one transaction that holds the `asteroidBeltTopUp` advisory lock
 * (`db/advisory-locks.ts`), so concurrent runs are serialized: two runs cannot both see the belt
 * below target and overfill it.
 *
 * @param services Database and catalog.
 * @param randomness Randomness of the new asteroids, for tests.
 * @returns The target, the count before and the number generated.
 */
export async function topUpAsteroidBelt(
  services: AsteroidBeltServices,
  randomness: AsteroidBeltRandomness = {},
): Promise<AsteroidBeltReport> {
  const mapConfig = mapRules(services.catalog)
  const target = mapConfig.asteroidSpawnRules.targetNonDepletedAsteroids

  return services.db.transaction(async (tx) => {
    await tx.execute(advisoryTransactionLock(AdvisoryLockKey.asteroidBeltTopUp))

    const [{ count: before } = { count: 0 }] = await tx
      .select({ count: sql<number>`count(*)::int` })
      .from(asteroid)
      .where(eq(asteroid.isDepleted, false))

    const missing = Math.max(target - before, 0)
    if (missing === 0) {
      return { target, before, generated: 0 }
    }

    const existingAsteroidPoints = await tx.select({ x: asteroid.x, y: asteroid.y }).from(asteroid)
    const stationPoints = await tx.select({ x: stations.x, y: stations.y }).from(stations)

    const rows = buildAsteroidSpawnBatch({
      templates: services.catalog.config.asteroids.asteroid_templates,
      worldBounds: mapConfig.worldBounds,
      minStationDistance: mapConfig.spawnConstraints.minStationToAsteroidDistance,
      minAsteroidSeparation: mapConfig.spawnConstraints.minAsteroidSeparation,
      stationPoints,
      existingAsteroidPoints,
      countToGenerate: missing,
      ...randomness,
    })
    await tx.insert(asteroid).values(rows)

    return { target, before, generated: rows.length }
  })
}

/**
 * One-line summary of a top-up, for command-line output.
 *
 * @param report Outcome of `topUpAsteroidBelt`.
 * @returns For example `Asteroid belt: generated 12, non-depleted 200/200.`
 */
export function describeAsteroidBeltReport(report: AsteroidBeltReport): string {
  const after = report.before + report.generated
  return report.generated === 0
    ? `Asteroid belt: nothing to generate, non-depleted ${report.before}/${report.target}.`
    : `Asteroid belt: generated ${report.generated}, non-depleted ${after}/${report.target}.`
}
