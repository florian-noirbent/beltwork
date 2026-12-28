import type { IdempotentSettleDeps } from '../application/idempotent-command.js'
import type { SettleStationDeps } from '../application/settle-station.js'
import type { Tx } from '../db/client.js'
import type { AppServices } from '../types/api.js'

export function settleStationDeps(services: AppServices): SettleStationDeps<Tx> {
  return {
    transactions: services.stationTransactions,
    stations: services.stationRepository,
    asteroids: services.asteroidLocks,
    journal: services.stationJournal,
    wakeSchedule: services.stationWakeSchedule,
    stationRules: services.stationRules,
    netWorths: services.stationNetWorths,
    netWorthValuation: services.netWorthValuation,
    catalog: services.catalog,
    observeSettle: ({ trigger, result, seconds }) =>
      services.metrics.stationSettleDuration.observe({ trigger, result }, seconds),
  }
}

export function idempotentSettleDeps(services: AppServices): IdempotentSettleDeps<Tx> {
  return { ...settleStationDeps(services), idempotencyKeys: services.idempotencyKeys }
}
