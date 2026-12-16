import {
  bootstrapHubs,
  describeBootstrapHubsReport,
  type BootstrapHubsReport,
} from '../application/hub/bootstrap-hubs.js'
import {
  describeAsteroidBeltReport,
  topUpAsteroidBelt,
  type AsteroidBeltRandomness,
  type AsteroidBeltReport,
} from './asteroid-belt.service.js'
import {
  describeIdempotencyKeysCleanupReport,
  ensureIdempotencyKeysCleanupScheduled,
  type IdempotencyKeysCleanupReport,
} from './idempotency-keys-cleanup.service.js'
import {
  describeSystemAccountsReport,
  ensureSystemAccounts,
  type SystemAccountsReport,
} from './system-accounts.service.js'
import type { AppServices } from '../types/api.js'
import {
  bootstrapContractWeeks,
  describeContractBootstrapReport,
  type ContractBootstrapReport,
} from './contract.service.js'
import { hubPorts } from './hub.service.js'

/**
 * What `bootstrapWorld` needs: the database, the catalog and the clock, which dates the `retune`
 * rows of the hub step and names the current contract week. Declared on its own, not as the services of one step, so a later step can
 * need more without changing the others.
 */
export type WorldBootstrapServices = Pick<AppServices, 'db' | 'catalog' | 'clock'>

/** Randomness of the generated world, injected by tests. */
export type WorldBootstrapOptions = {
  asteroidBelt?: AsteroidBeltRandomness
}

/** Outcome of each bootstrap step. */
export type WorldBootstrapReport = {
  asteroidBelt: AsteroidBeltReport
  systemAccounts: SystemAccountsReport
  hubs: BootstrapHubsReport
  contracts: ContractBootstrapReport
  idempotencyKeys: IdempotencyKeysCleanupReport
}

/**
 * Brings a migrated database to a playable state. Each step creates only what is missing, so the
 * bootstrap is idempotent: running it twice leaves the same world as running it once. It never
 * deletes or changes player data, and never changes a hub stock or an existing contract.
 *
 * Steps, in order:
 *
 * 1. Asteroid belt: top up the non-depleted asteroids to the map target (`topUpAsteroidBelt`).
 * 2. System accounts: create the ledger's treasury if it is missing (`ensureSystemAccounts`).
 *    Player creation pays the starting grant from it, so a database is not playable without it.
 * 3. Hubs: create the missing hubs of `hubs.json` with their ledger account, and their missing
 *    commodities at `target_stock`; store the parameters of a commodity whose config changed, with a
 *    `retune` row, and leave its stock as it is (`bootstrapHubs`).
 * 4. Contracts: create the missing `contract` account of every issuing hub of `contracts.json`,
 *    ensure the contract week of the clock's time with its cycler path and its contracts, and create
 *    the world-scoped event `contracts.week.open.v1`, due when that week closes, if it is missing
 *    (`bootstrapContractWeeks`). It needs the hub rows of step 3.
 * 5. Idempotency keys: create the world-scoped event that deletes old idempotency keys if it is
 *    missing (`ensureIdempotencyKeysCleanupScheduled`). Without it the keys are never deleted.
 *
 * @param services Database, catalog and clock.
 * @param options Randomness of the generated world, for tests.
 * @returns What each step did.
 */
export async function bootstrapWorld(
  services: WorldBootstrapServices,
  options: WorldBootstrapOptions = {},
): Promise<WorldBootstrapReport> {
  const asteroidBelt = await topUpAsteroidBelt(services, options.asteroidBelt)
  const systemAccounts = await ensureSystemAccounts(services)
  const hubs = await bootstrapHubs(hubPorts(services), {
    hubs: services.catalog.config.hubs,
    effectiveAt: services.clock.now(),
  })
  const contracts = await bootstrapContractWeeks(services)
  const idempotencyKeys = await ensureIdempotencyKeysCleanupScheduled(services)
  return { asteroidBelt, systemAccounts, hubs, contracts, idempotencyKeys }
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
    describeBootstrapHubsReport(report.hubs),
    describeContractBootstrapReport(report.contracts),
    describeIdempotencyKeysCleanupReport(report.idempotencyKeys),
  ]
}
