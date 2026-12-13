import {
  describeAsteroidBeltReport,
  topUpAsteroidBelt,
  type AsteroidBeltRandomness,
  type AsteroidBeltReport,
} from './asteroid-belt.service.js'
import type { AppServices } from '../types/api.js'

/**
 * What `bootstrapWorld` needs: the database and the catalog. Declared on its own, not as the
 * services of one step, so a later step can need more without changing the others.
 */
export type WorldBootstrapServices = Pick<AppServices, 'db' | 'catalog'>

/** Randomness of the generated world, injected by tests. */
export type WorldBootstrapOptions = {
  asteroidBelt?: AsteroidBeltRandomness
}

/** Outcome of each bootstrap step. */
export type WorldBootstrapReport = {
  asteroidBelt: AsteroidBeltReport
}

/**
 * Brings a migrated database to a playable state. Each step creates only what is missing, so the
 * bootstrap is idempotent: running it twice leaves the same world as running it once. It never
 * deletes or changes player data.
 *
 * Steps, in order:
 *
 * 1. Asteroid belt: top up the non-depleted asteroids to the map target (`topUpAsteroidBelt`).
 *
 * Later roadmap items add steps here (system accounts in `P6-02`, NPC stock in `P7-03`).
 *
 * @param services Database and catalog.
 * @param options Randomness of the generated world, for tests.
 * @returns What each step did.
 */
export async function bootstrapWorld(
  services: WorldBootstrapServices,
  options: WorldBootstrapOptions = {},
): Promise<WorldBootstrapReport> {
  const asteroidBelt = await topUpAsteroidBelt(services, options.asteroidBelt)
  return { asteroidBelt }
}

/**
 * Summary of a bootstrap, one line per step, for command-line output.
 *
 * @param report Outcome of `bootstrapWorld`.
 * @returns The summary lines.
 */
export function describeWorldBootstrapReport(report: WorldBootstrapReport): string[] {
  return [describeAsteroidBeltReport(report.asteroidBelt)]
}
