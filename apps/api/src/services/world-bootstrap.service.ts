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
  describeAnalyticsScheduleReport,
  ensureAnalyticsCaptureScheduled,
  type AnalyticsScheduleReport,
} from './analytics.service.js'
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

export function stationNetWorthRecount({
  db,
  catalog,
}: Pick<AppServices, 'db' | 'catalog'>): DrizzleStationNetWorthRecount {
  return new DrizzleStationNetWorthRecount(db, {
    scorePerPoint: catalog.config.contracts.reputation.score_per_point,
    operators: new Map(catalog.config.hubs.hubs.map((hub) => [hub.id, hub.operator])),
  })
}

type WorldBootstrapServices = Pick<AppServices, 'db' | 'catalog' | 'clock'>

type WorldBootstrapReport = {
  asteroidBelt: AsteroidBeltReport
  asteroidBeltSchedule: AsteroidBeltScheduleReport
  systemAccounts: SystemAccountsReport
  hubs: BootstrapHubsReport
  contracts: ContractBootstrapReport
  idempotencyKeys: IdempotencyKeysCleanupReport
  guests: GuestCleanupScheduleReport
  chat: ChatCleanupScheduleReport
  oldRows: OldRowsCleanupScheduleReport
  analytics: AnalyticsScheduleReport
  netWorth: StationNetWorthRecountReport
}

/**
 * Brings a migrated database to a playable state. Idempotent: each step creates only what is
 * missing. It never deletes or changes player data but the stored net worth, a hub stock or an
 * existing contract.
 *
 * The contracts need the hub rows, so the hubs come first. Without the cleanup events, old
 * keys, messages and other rows would never be deleted. The net worth is recounted for every station, since
 * a change of the config changes every value (ADR-0012, section 6).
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
  const analytics = await ensureAnalyticsCaptureScheduled(services)
  const netWorth = await recountStationNetWorths({
    recount: stationNetWorthRecount(services),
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
    analytics,
    netWorth,
  }
}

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
    describeAnalyticsScheduleReport(report.analytics),
    describeStationNetWorthRecountReport(report.netWorth),
  ]
}
