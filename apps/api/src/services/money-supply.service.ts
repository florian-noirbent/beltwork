import type { MoneySupplyReport } from '../application/ports/ledger.js'
import type { AppServices } from '../types/api.js'

/**
 * Reads the money supply report of the ledger (ADR-0008, section 7) for an interval: the money
 * supply at both ends and the credits each entry kind moved in between. The API's metrics read it
 * from the first entry to the current time on every scrape (`addLedgerCollector`).
 *
 * @param services Database, ledger and, for the default end, the clock.
 * @param range Start (`null` for the first entry) and end; the end defaults to the clock's time.
 * @returns The report.
 */
export function readMoneySupplyReport(
  services: Pick<AppServices, 'db' | 'ledger' | 'clock'>,
  range: { from: Date | null; to?: Date } = { from: null },
): Promise<MoneySupplyReport> {
  const to = range.to ?? services.clock.now()
  return services.db.transaction((tx) =>
    services.ledger.moneySupplyReport(tx, { from: range.from, to }),
  )
}
