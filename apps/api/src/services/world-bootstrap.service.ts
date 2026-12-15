import {
  describeAsteroidBeltReport,
  topUpAsteroidBelt,
  type AsteroidBeltRandomness,
  type AsteroidBeltReport,
} from './asteroid-belt.service.js'
import {
  describeSystemAccountsReport,
  ensureSystemAccounts,
  type SystemAccountsReport,
} from './system-accounts.service.js'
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
  systemAccounts: SystemAccountsReport
}

/**
 * Brings a migrated database to a playable state. Each step creates only what is missing, so the
 * bootstrap is idempotent: running it twice leaves the same world as running it once. It never
 * deletes or changes player data.
 *
 * Steps, in order:
 *
 * 1. Asteroid belt: top up the non-depleted asteroids to the map target (`topUpAsteroidBelt`).
 * 2. System accounts: create the ledger's treasury if it is missing (`ensureSystemAccounts`).
 *    Player creation pays the starting grant from it, so a database is not playable without it.
 *
 * Later roadmap items add steps here (the hubs with their stock and accounts in `P6-12`, the
 * current contract week in `P6-16`).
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
  const systemAccounts = await ensureSystemAccounts(services)
  return { asteroidBelt, systemAccounts }
}

/**
 * Summary of a bootstrap, one line per step, for command-line output.
 *
 * @param report Outcome of `bootstrapWorld`.
 * @returns The summary lines.
 */
export function describeWorldBootstrapReport(report: WorldBootstrapReport): string[] {
  return [
    describeAsteroidBeltReport(report.asteroidBelt),
    describeSystemAccountsReport(report.systemAccounts),
  ]
}
