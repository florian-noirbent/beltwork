import type { MoneySupplyReport } from '../application/ports/ledger.js'
import type { AppServices } from '../types/api.js'

/** See ADR-0008, section 7. */
export function readMoneySupplyReport(
  services: Pick<AppServices, 'db' | 'ledger' | 'clock'>,
  range: { from: Date | null; to?: Date } = { from: null },
): Promise<MoneySupplyReport> {
  const to = range.to ?? services.clock.now()
  return services.db.transaction((tx) =>
    services.ledger.moneySupplyReport(tx, { from: range.from, to }),
  )
}
