import {
  describeStationNetWorthRecountReport,
  netWorthValuationFromCatalog,
  recountStationNetWorths,
  type StationNetWorthRecountReport,
} from '../application/leaderboard/station-net-worth.js'
import {
  bootstrapHubs,
  describeBootstrapHubsReport,
  type BootstrapHubsReport,
} from '../application/hub/bootstrap-hubs.js'
import { DrizzleStationNetWorthRecount } from '../infra/station-net-worth-recount.js'
import { DrizzleStationNetWorths } from '../infra/station-net-worths.js'
import {
  describeAsteroidBeltReport,
  describeAsteroidBeltScheduleReport,
  ensureAsteroidBeltTopUpScheduled,
  topUpAsteroidBelt,
  type AsteroidBeltReport,
  type AsteroidBeltScheduleReport,
} from './asteroid-belt.service.js'
import {
  describeChatCleanupScheduleReport,
  ensureChatCleanupScheduled,
  type ChatCleanupScheduleReport,
} from './chat-cleanup.service.js'
import {
  describeIdempotencyKeysCleanupReport,
  ensureIdempotencyKeysCleanupScheduled,
  type IdempotencyKeysCleanupReport,
} from './idempotency-keys-cleanup.service.js'
import {
  describeGuestCleanupScheduleReport,
  ensureGuestCleanupScheduled,
  type GuestCleanupScheduleReport,
} from './guest-cleanup.service.js'
import {
  describeOldRowsCleanupScheduleReport,
  ensureOldRowsCleanupScheduled,
  type OldRowsCleanupScheduleReport,
} from './old-rows-cleanup.service.js'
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
 * What `bootstrapWorld` needs: the database, the catalog and the clock, which seeds and dates the
 * asteroids of the belt step, dates the `retune` rows of the hub step and names the current
 * contract week. Declared on its own, not as the services of one step, so a later step can need
 * more without changing the others.
 */
export type WorldBootstrapServices = Pick<AppServices, 'db' | 'catalog' | 'clock'>

/** Outcome of each bootstrap step. */
export type WorldBootstrapReport = {
  asteroidBelt: AsteroidBeltReport
  asteroidBeltSchedule: AsteroidBeltScheduleReport
  systemAccounts: SystemAccountsReport
  hubs: BootstrapHubsReport
  contracts: ContractBootstrapReport
  idempotencyKeys: IdempotencyKeysCleanupReport
  guests: GuestCleanupScheduleReport
  chat: ChatCleanupScheduleReport
  oldRows: OldRowsCleanupScheduleReport
  netWorth: StationNetWorthRecountReport
}

/**
 * Brings a migrated database to a playable state. Each step creates only what is missing, so the
 * bootstrap is idempotent: running it twice leaves the same world as running it once. It never
 * deletes or changes player data, and never changes a hub stock or an existing contract. The one
 * table of players' stations it writes, `station_net_worth`, is derived from their other rows.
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
 * 5. Contracts: create the missing `contract` account of every issuing hub of `contracts.json`,
 *    ensure the contract week of the clock's time with its cycler path and its contracts, and create
 *    the world-scoped event `contracts.week.open.v1`, due when that week closes, if it is missing
 *    (`bootstrapContractWeeks`). It needs the hub rows of step 4.
 * 6. Idempotency keys: create the world-scoped event that deletes old idempotency keys if it is
 *    missing (`ensureIdempotencyKeysCleanupScheduled`). Without it the keys are never deleted.
 * 7. Guests: create the world-scoped event that deletes abandoned guests if it is missing
 *    (`ensureGuestCleanupScheduled`). Without it they are only deleted when they log out.
 * 8. Chat: create the world-scoped event that deletes old chat messages if it is missing
 *    (`ensureChatCleanupScheduled`). Without it the messages are never deleted.
 * 9. Old rows: create the world-scoped event that deletes ended sessions, old journal entries and
 *    old depleted asteroids if it is missing (`ensureOldRowsCleanupScheduled`).
 * 10. Net worth: count the stored net worth of every station again from its stored rows at the
 *    catalog's base values and building costs, and create the rows that are missing
 *    (`recountStationNetWorths`, ADR-0012, section 6). It settles no station. A change of the
 *    values in the config changes every row here, and a station that the previous release created
 *    or changed during a rollout gets its row.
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
  const contracts = await bootstrapContractWeeks(services)
  const idempotencyKeys = await ensureIdempotencyKeysCleanupScheduled(services)
  const guests = await ensureGuestCleanupScheduled(services)
  const chat = await ensureChatCleanupScheduled(services)
  const oldRows = await ensureOldRowsCleanupScheduled(services)
  const netWorth = await recountStationNetWorths({
    recount: new DrizzleStationNetWorthRecount(services.db),
    netWorths: new DrizzleStationNetWorths(),
    netWorthValuation: netWorthValuationFromCatalog(services.catalog),
  })
  return {
    asteroidBelt,
    asteroidBeltSchedule,
    systemAccounts,
    hubs,
    contracts,
    idempotencyKeys,
    guests,
    chat,
    oldRows,
    netWorth,
  }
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
    describeContractBootstrapReport(report.contracts),
    describeIdempotencyKeysCleanupReport(report.idempotencyKeys),
    describeGuestCleanupScheduleReport(report.guests),
    describeChatCleanupScheduleReport(report.chat),
    describeOldRowsCleanupScheduleReport(report.oldRows),
    describeStationNetWorthRecountReport(report.netWorth),
  ]
}
