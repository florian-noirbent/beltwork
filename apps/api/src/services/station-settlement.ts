import type { SettleStationDeps } from '../application/settle-station.js'
import type { Tx } from '../db/client.js'
import type { AppServices } from '../types/api.js'

/**
 * The ports and settings of the settle sequence (`settleStation`, `settleStationOfPlayer`), taken
 * from the service container: the four station ports, the station rules of the simulation, the
 * game catalog for journal text, and
 * the histogram `beltwork_station_settle_duration_seconds` of the process's metrics.
 *
 * @param services App services.
 * @returns The dependencies of the settle use case.
 */
export function settleStationDeps(services: AppServices): SettleStationDeps<Tx> {
  return {
    transactions: services.stationTransactions,
    stations: services.stationRepository,
    journal: services.stationJournal,
    wakeSchedule: services.stationWakeSchedule,
    stationRules: services.stationRules,
    catalog: services.catalog,
    observeSettle: ({ trigger, result, seconds }) =>
      services.metrics.stationSettleDuration.observe({ trigger, result }, seconds),
  }
}
