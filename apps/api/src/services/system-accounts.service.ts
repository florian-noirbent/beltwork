import { accounts } from '../db/schema.js'
import type { AppServices } from '../types/api.js'

/** What `ensureSystemAccounts` needs: the database. */
export type SystemAccountsServices = Pick<AppServices, 'db'>

/** Outcome of `ensureSystemAccounts`. */
export type SystemAccountsReport = {
  /** Whether this run created the treasury, or found it. */
  treasury: 'created' | 'existing'
}

/**
 * Creates the system accounts of the ledger that are missing (ADR-0008, section 2). Today that is
 * the treasury, which pays the starting grant. The hub and contract accounts come with the hubs
 * (`bootstrapHubs`) and the contracts (`bootstrapContracts`). It never changes or deletes an account, so running it
 * again changes nothing.
 *
 * The unique index `accounts_treasury_unique_idx` keeps the world at one treasury: when two runs
 * overlap, the second insert does nothing.
 *
 * @param services Database.
 * @returns What it created.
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

/**
 * One-line summary of the step, for command-line output.
 *
 * @param report Outcome of `ensureSystemAccounts`.
 * @returns For example `System accounts: created the treasury.`
 */
export function describeSystemAccountsReport(report: SystemAccountsReport): string {
  return report.treasury === 'created'
    ? 'System accounts: created the treasury.'
    : 'System accounts: nothing to create, the treasury exists.'
}
