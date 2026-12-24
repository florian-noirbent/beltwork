import { accounts } from '../db/schema.js'
import type { AppServices } from '../types/api.js'

type SystemAccountsServices = Pick<AppServices, 'db'>

export type SystemAccountsReport = {
  treasury: 'created' | 'existing'
}

/**
 * Creates the treasury, which pays the starting grant (ADR-0008, section 2), when it is missing.
 * `accounts_treasury_unique_idx` keeps the world at one treasury when two runs overlap.
 */
export async function ensureSystemAccounts(
  services: SystemAccountsServices,
): Promise<SystemAccountsReport> {
  const created = await services.db
    .insert(accounts)
    .values({ kind: 'treasury' })
    .onConflictDoNothing()
    .returning({ id: accounts.id })
  return { treasury: created.length > 0 ? 'created' : 'existing' }
}

export function describeSystemAccountsReport(report: SystemAccountsReport): string {
  return report.treasury === 'created'
    ? 'System accounts: created the treasury.'
    : 'System accounts: nothing to create, the treasury exists.'
}
