import type {
  ContractLeaderboardResponse,
  ContractsResponse,
  DeliveryQuoteRequest,
  DeliveryQuoteResponse,
  TradeTripCommitResponse,
} from '@beltwork/contracts'
import type { TripLine } from '@beltwork/domain'
import { randomUUID } from 'node:crypto'
import {
  bootstrapContracts,
  type BootstrapContractsReport,
} from '../application/contract/bootstrap-contracts.js'
import { commitDeliveryTripForPlayer } from '../application/contract/commit-delivery-trip.js'
import { readContractLeaderboard } from '../application/contract/contract-leaderboard.js'
import { contractWeekRulesFromCatalog } from '../application/contract/contract-rules.js'
import type { DeliveryConfig } from '../application/contract/delivery-config.js'
import type { ContractWeekDeps } from '../application/contract/ensure-contract-week.js'
import { listContracts } from '../application/contract/list-contracts.js'
import { quoteDelivery } from '../application/contract/quote-delivery.js'
import type { IdempotentRequest } from '../application/idempotent-command.js'
import type { Tx } from '../db/client.js'
import { domainEvents } from '../db/schema.js'
import { DrizzleContractRepository } from '../infra/contract.repository.js'
import { DrizzlePlayerActivity } from '../infra/player-connections.js'
import { DrizzleTradeTripQueries } from '../infra/trade-trip-queries.js'
import { DrizzleTransactions } from '../infra/transactions.js'
import type { AppServices } from '../types/api.js'
import { WORLD_EVENT_SCOPE } from './domain-events/event-scope.js'
import { idempotentSettleDeps } from './station-settlement.js'

/**
 * The world-scoped event that opens each contract week on time (ADR-0011, section 6). There is one
 * row of it, whose `idempotency_key` is the event type itself; its handler
 * (`handlers/contract-week-open.handler.ts`) ensures the current week and moves the row to that
 * week's `closes_at`.
 */
export const CONTRACT_WEEK_OPEN_EVENT_TYPE = 'contracts.week.open.v1'

/**
 * Builds the Drizzle adapters that the contract use cases of `application/contract` run on:
 * transactions of `services.db`, the contract repository and the player activity, which counts the
 * bot players when `bots.json` says so. All are stateless.
 *
 * @param services The database, and the catalog.
 * @returns The ports.
 */
export function contractPorts(services: Pick<AppServices, 'db' | 'catalog'>): ContractWeekDeps<Tx> {
  return {
    transactions: new DrizzleTransactions(services.db),
    contractRepository: new DrizzleContractRepository(),
    playerActivity: new DrizzlePlayerActivity({
      countBots: services.catalog.config.bots.population.count_in_contract_budgets,
    }),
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

/** The station reads of the contract routes; stateless, so one instance serves every request. */
const tradeTripQueries = new DrizzleTradeTripQueries()

/**
 * The game config of the delivery use cases, from the service container.
 *
 * @param services The catalog and the Trade Dock rules.
 * @returns The contract rules, the Trade Dock and the gate.
 */
export function deliveryConfig(
  services: Pick<AppServices, 'catalog' | 'tradeDock'>,
): DeliveryConfig {
  return {
    weeks: contractWeekRulesFromCatalog(services.catalog),
    tradeDock: services.tradeDock,
    minTradeDockLevel: services.catalog.config.contracts.min_trade_dock_level,
  }
}

/**
 * `GET /v1/contracts` (`listContracts`), at the clock time.
 *
 * @param services App services.
 * @param playerId The player.
 * @param week A UTC date (`YYYY-MM-DD`) of the wanted week, or `undefined` for the current week.
 * @returns The week and its contracts.
 */
export function listContractsForPlayer(
  services: AppServices,
  playerId: string,
  week: string | undefined,
): Promise<ContractsResponse> {
  return listContracts(
    { ...contractPorts(services), tradeTrips: tradeTripQueries, config: deliveryConfig(services) },
    {
      playerId,
      now: services.clock.now().getTime(),
      weekOf: week === undefined ? null : Date.parse(`${week}T00:00:00.000Z`),
    },
  )
}

/**
 * `GET /v1/contracts/:contractId/leaderboard` (`readContractLeaderboard`).
 *
 * @param services App services.
 * @param playerId The calling player, whose row is marked.
 * @param contractId The contract.
 * @param offset The rows to skip from the top, the decoded cursor.
 * @returns The page.
 */
export function getContractLeaderboard(
  services: AppServices,
  playerId: string,
  contractId: string,
  offset: number,
): Promise<ContractLeaderboardResponse> {
  return readContractLeaderboard(contractPorts(services), {
    playerId,
    contractId,
    offset,
    encodeCursor: encodeLeaderboardCursor,
  })
}

/**
 * Encodes the rows before a page as the opaque `next_cursor` of
 * `GET /v1/contracts/:contractId/leaderboard`.
 *
 * @param offset Rows from the top of the board, at least 1.
 * @returns Base64url of `{"offset": ...}`.
 */
export function encodeLeaderboardCursor(offset: number): string {
  return Buffer.from(JSON.stringify({ offset }), 'utf8').toString('base64url')
}

/**
 * Decodes a cursor made by `encodeLeaderboardCursor`.
 *
 * @param rawCursor Cursor sent by the client.
 * @returns The offset, or `null` when it is not one `encodeLeaderboardCursor` could have made.
 */
export function decodeLeaderboardCursor(rawCursor: string): number | null {
  let payload: unknown
  try {
    payload = JSON.parse(Buffer.from(rawCursor, 'base64url').toString('utf8'))
  } catch {
    return null
  }
  if (typeof payload !== 'object' || payload === null) {
    return null
  }
  const { offset } = payload as Record<string, unknown>
  return typeof offset === 'number' && Number.isSafeInteger(offset) && offset >= 1 ? offset : null
}

/**
 * `POST /v1/contracts/quotes` (`quoteDelivery`), at the clock time.
 *
 * @param services App services.
 * @param playerId The player.
 * @param body The lines.
 * @returns The quote.
 */
export function quoteDeliveryForPlayer(
  services: AppServices,
  playerId: string,
  body: DeliveryQuoteRequest,
): Promise<DeliveryQuoteResponse> {
  return quoteDelivery(
    {
      transactions: new DrizzleTransactions(services.db),
      contractRepository: new DrizzleContractRepository(),
      tradeTrips: tradeTripQueries,
      config: deliveryConfig(services),
    },
    {
      playerId,
      at: services.clock.now().getTime(),
      lines: body.lines.map((line) => ({
        side: 'deliver',
        contractId: line.contract_id,
        quantity: line.quantity,
      })),
    },
  )
}

/**
 * `POST /v1/trade/trips` with the destination `cycler` (`commitDeliveryTripForPlayer`), at the
 * clock time.
 *
 * @param services App services.
 * @param playerId The player.
 * @param lines The lines of the request, in the domain's form.
 * @param idempotency The idempotency key of the request, or `null`.
 * @returns The trip and the balances after the commit.
 */
export function commitDeliveryTrip(
  services: AppServices,
  playerId: string,
  lines: readonly TripLine[],
  idempotency: IdempotentRequest<TradeTripCommitResponse> | null,
): Promise<TradeTripCommitResponse> {
  return commitDeliveryTripForPlayer(
    {
      ...idempotentSettleDeps(services),
      contractRepository: new DrizzleContractRepository(),
      ledger: services.ledger,
      config: deliveryConfig(services),
      newTripId: randomUUID,
    },
    { playerId, effectiveAt: services.clock.now().getTime(), lines, idempotency },
  )
}
