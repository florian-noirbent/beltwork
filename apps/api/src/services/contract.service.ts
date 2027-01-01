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
import { DrizzlePlayerReputations } from '../infra/player-reputations.js'
import { DrizzlePlayerActivity } from '../infra/player-connections.js'
import { DrizzleTradeTripQueries } from '../infra/trade-trip-queries.js'
import { DrizzleTransactions } from '../infra/transactions.js'
import type { AppServices } from '../types/api.js'
import { WORLD_EVENT_SCOPE } from './domain-events/event-scope.js'
import { idempotentSettleDeps } from './station-settlement.js'

/**
 * Opens each contract week on time (ADR-0011, section 6). There is one row of it, whose
 * `idempotency_key` is the event type itself.
 */
export const CONTRACT_WEEK_OPEN_EVENT_TYPE = 'contracts.week.open.v1'

export function playerReputations({
  catalog,
}: Pick<AppServices, 'catalog'>): DrizzlePlayerReputations {
  return new DrizzlePlayerReputations(catalog.config.contracts.reputation.score_per_point)
}

export function contractPorts(services: Pick<AppServices, 'db' | 'catalog'>): ContractWeekDeps<Tx> {
  return {
    transactions: new DrizzleTransactions(services.db),
    contractRepository: new DrizzleContractRepository(),
    playerActivity: new DrizzlePlayerActivity({
      countBots: services.catalog.config.bots.population.count_in_contract_budgets,
    }),
    playerReputations: playerReputations(services),
  }
}

type ContractBootstrapServices = Pick<AppServices, 'db' | 'catalog' | 'clock'>

export type ContractBootstrapReport = BootstrapContractsReport & {
  openEvent: 'created' | 'existing'
}

/**
 * The contract accounts, the current week and the event that opens the next one. Idempotent: an
 * existing event row is never moved.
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

const tradeTripQueries = new DrizzleTradeTripQueries()

function deliveryConfig(
  services: Pick<AppServices, 'catalog' | 'tradeDock' | 'stationRules'>,
): DeliveryConfig {
  return {
    weeks: contractWeekRulesFromCatalog(services.catalog),
    tradeDock: services.tradeDock,
    minTradeDockLevel: services.catalog.config.contracts.min_trade_dock_level,
    vip: services.stationRules.vip,
  }
}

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

/** The cursor is the number of rows before the page. */
function encodeLeaderboardCursor(offset: number): string {
  return Buffer.from(JSON.stringify({ offset }), 'utf8').toString('base64url')
}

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
      playerReputations: playerReputations(services),
      ledger: services.ledger,
      config: deliveryConfig(services),
      newTripId: randomUUID,
    },
    { playerId, effectiveAt: services.clock.now().getTime(), lines, idempotency },
  )
}
