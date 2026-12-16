import {
  bootstrapHubs,
  describeBootstrapHubsReport,
  type BootstrapHubsReport,
} from '../application/hub/bootstrap-hubs.js'
import {
  describeAsteroidBeltReport,
  describeAsteroidBeltScheduleReport,
  ensureAsteroidBeltTopUpScheduled,
  topUpAsteroidBelt,
  type AsteroidBeltReport,
  type AsteroidBeltScheduleReport,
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
import { hubPorts } from './hub.service.js'

/**
 * What `bootstrapWorld` needs: the database, the catalog and the clock, which seeds and dates the
 * asteroids of the belt step and dates the `retune` rows of the hub step. Declared on its own, not as the services of one step, so a later step can
 * need more without changing the others.
 */
export type WorldBootstrapServices = Pick<AppServices, 'db' | 'catalog' | 'clock'>

/** Outcome of each bootstrap step. */
export type WorldBootstrapReport = {
  asteroidBelt: AsteroidBeltReport
  asteroidBeltSchedule: AsteroidBeltScheduleReport
  systemAccounts: SystemAccountsReport
  hubs: BootstrapHubsReport
  idempotencyKeys: IdempotencyKeysCleanupReport
}

/**
 * Brings a migrated database to a playable state. Each step creates only what is missing, so the
 * bootstrap is idempotent: running it twice leaves the same world as running it once. It never
 * deletes or changes player data, and never changes a hub stock.
 *
 * Steps, in order:
 *
 * 1. Asteroid belt: top up the non-depleted asteroids to the map target, with the station scan
 *    guarantee first when it is on (`topUpAsteroidBelt`), at the clock time, which seeds the
 *    placement. So two runs at different times place different asteroids, but a run on a full belt
 *    places none.
 * 2. Asteroid belt schedule: create the repeating row of the world-scoped event that tops the belt
 *    up during play if it is missing (`ensureAsteroidBeltTopUpScheduled`).
 * 3. System accounts: create the ledger's treasury if it is missing (`ensureSystemAccounts`).
 *    Player creation pays the starting grant from it, so a database is not playable without it.
 * 4. Hubs: create the missing hubs of `hubs.json` with their ledger account, and their missing
 *    commodities at `target_stock`; store the parameters of a commodity whose config changed, with a
 *    `retune` row, and leave its stock as it is (`bootstrapHubs`).
 * 5. Idempotency keys: create the world-scoped event that deletes old idempotency keys if it is
 *    missing (`ensureIdempotencyKeysCleanupScheduled`). Without it the keys are never deleted.
 *
 * A later roadmap item adds a step here (the current contract week in `P6-16`).
 *
 * @param services Database, catalog and clock.
 * @returns What each step did.
 */
export async function bootstrapWorld(
  services: WorldBootstrapServices,
): Promise<WorldBootstrapReport> {
  const asteroidBelt = await topUpAsteroidBelt(services, services.clock.now())
  const asteroidBeltSchedule = await ensureAsteroidBeltTopUpScheduled(services)
  const systemAccounts = await ensureSystemAccounts(services)
  const hubs = await bootstrapHubs(hubPorts(services), {
    hubs: services.catalog.config.hubs,
    effectiveAt: services.clock.now(),
  })
  const idempotencyKeys = await ensureIdempotencyKeysCleanupScheduled(services)
  return { asteroidBelt, asteroidBeltSchedule, systemAccounts, hubs, idempotencyKeys }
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
    describeAsteroidBeltScheduleReport(report.asteroidBeltSchedule),
    describeSystemAccountsReport(report.systemAccounts),
    describeBootstrapHubsReport(report.hubs),
    describeIdempotencyKeysCleanupReport(report.idempotencyKeys),
  ]
}
