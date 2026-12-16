import {
  bootstrapContracts,
  type BootstrapContractsReport,
} from '../application/contract/bootstrap-contracts.js'
import { contractWeekRulesFromCatalog } from '../application/contract/contract-rules.js'
import type { ContractWeekDeps } from '../application/contract/ensure-contract-week.js'
import type { Tx } from '../db/client.js'
import { domainEvents } from '../db/schema.js'
import { DrizzleContractRepository } from '../infra/contract.repository.js'
import { DrizzlePlayerActivity } from '../infra/player-connections.js'
import { DrizzleTransactions } from '../infra/transactions.js'
import type { AppServices } from '../types/api.js'
import { WORLD_EVENT_SCOPE } from './domain-events/event-scope.js'

/**
 * The world-scoped event that opens each contract week on time (ADR-0011, section 6). There is one
 * row of it, whose `idempotency_key` is the event type itself; its handler
 * (`handlers/contract-week-open.handler.ts`) ensures the current week and moves the row to that
 * week's `closes_at`.
 */
export const CONTRACT_WEEK_OPEN_EVENT_TYPE = 'contracts.week.open.v1'

/**
 * Builds the Drizzle adapters that the contract use cases of `application/contract` run on:
 * transactions of `services.db`, the contract repository and the player activity. All are stateless.
 *
 * @param services The database.
 * @returns The ports.
 */
export function contractPorts(services: Pick<AppServices, 'db'>): ContractWeekDeps<Tx> {
  return {
    transactions: new DrizzleTransactions(services.db),
    contractRepository: new DrizzleContractRepository(),
    playerActivity: new DrizzlePlayerActivity(),
  }
}

/** What `bootstrapContractWeeks` needs. */
export type ContractBootstrapServices = Pick<AppServices, 'db' | 'catalog' | 'clock'>

/** Outcome of `bootstrapContractWeeks`. */
export type ContractBootstrapReport = BootstrapContractsReport & {
  /** Whether this run created the row of `contracts.week.open.v1`, or found it. */
  openEvent: 'created' | 'existing'
}

/**
 * The contract step of the world bootstrap: the contract accounts and the current week
 * (`bootstrapContracts`), then the row of `contracts.week.open.v1`, due at the current week's
 * `closes_at`, when it is missing. An existing row is never moved, and the unique index on
 * `domain_events.idempotency_key` keeps the world at one row when two runs overlap. Running it again
 * changes nothing.
 *
 * @param services Database, catalog and clock.
 * @returns What it did.
 */
export async function bootstrapContractWeeks(
  services: ContractBootstrapServices,
): Promise<ContractBootstrapReport> {
  const report = await bootstrapContracts(
    contractPorts(services),
    contractWeekRulesFromCatalog(services.catalog),
    services.clock.now().getTime(),
  )
  const created = await services.db
    .insert(domainEvents)
    .values({
      ...WORLD_EVENT_SCOPE,
      eventType: CONTRACT_WEEK_OPEN_EVENT_TYPE,
      payloadJson: {},
      dueAt: new Date(report.nextOpensAt),
      idempotencyKey: CONTRACT_WEEK_OPEN_EVENT_TYPE,
    })
    .onConflictDoNothing({ target: domainEvents.idempotencyKey })
    .returning({ id: domainEvents.id })
  return { ...report, openEvent: created.length > 0 ? 'created' : 'existing' }
}

/**
 * One-line summary of the step, for command-line output.
 *
 * @param report Outcome of `bootstrapContractWeeks`.
 * @returns For example `Contracts: created 2 contract accounts, created the current week, scheduled the week opening.`
 */
export function describeContractBootstrapReport(report: ContractBootstrapReport): string {
  const accounts = report.createdAccounts.length
  const parts = [
    accounts === 0
      ? 'no contract account to create'
      : `created ${String(accounts)} contract account${accounts === 1 ? '' : 's'}`,
    {
      created: 'created the current week',
      existing: 'the current week exists',
      superseded: 'a later week exists',
    }[report.currentWeek],
    report.openEvent === 'created' ? 'scheduled the week opening' : 'the week opening is scheduled',
  ]
  return `Contracts: ${parts.join(', ')}.`
}
