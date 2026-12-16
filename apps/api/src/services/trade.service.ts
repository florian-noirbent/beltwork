import type {
  TradeQuoteRequest,
  TradeQuoteResponse,
  TradeTripCommitResponse,
  TradeTripRequest,
  TradeTripsResponse,
} from '@beltwork/contracts'
import type { HubTradeTrip } from '@beltwork/domain'
import { randomUUID } from 'node:crypto'
import type { IdempotentRequest } from '../application/idempotent-command.js'
import { commitTradeTripForPlayer } from '../application/trade/commit-trade-trip.js'
import { listTradeTripsForPlayer } from '../application/trade/list-trade-trips.js'
import { quoteTrade } from '../application/trade/quote-trade.js'
import { toTradeLines, type TradeConfig } from '../application/trade/trade-config.js'
import { DrizzleTradeTripQueries } from '../infra/trade-trip-queries.js'
import type { AppMetrics } from '../observability/app-metrics.js'
import type { AppServices } from '../types/api.js'
import { hubPorts } from './hub.service.js'
import { idempotentSettleDeps, settleStationDeps } from './station-settlement.js'

/** The trade reads of trips and stations; stateless, so one instance serves every request. */
const tradeTripQueries = new DrizzleTradeTripQueries()

/**
 * The game config of the trade use cases, from the service container.
 *
 * @param services App services.
 * @returns The hubs, the Trade Dock and the storage rules.
 */
export function tradeConfig(
  services: Pick<AppServices, 'catalog' | 'tradeDock' | 'stationRules'>,
): TradeConfig {
  return {
    hubs: services.catalog.config.hubs,
    tradeDock: services.tradeDock,
    storage: services.stationRules.storage,
  }
}

/**
 * Counts a committed trip in the trade throughput metrics: one trip for its hub, and its units by
 * side.
 *
 * @param metrics Metrics of the process.
 * @param trip The trip, as committed.
 */
export function countCommittedTrip(metrics: AppMetrics, trip: HubTradeTrip): void {
  metrics.tradeTripsCommitted.inc({ hub_id: trip.hubId })
  for (const line of trip.lines) {
    metrics.tradeUnits.inc({ hub_id: trip.hubId, side: line.side }, line.quantity)
  }
}

/**
 * `POST /v1/hubs/:hubId/quotes` (`quoteTrade`).
 *
 * @param services App services.
 * @param playerId The player.
 * @param hubId The hub of the path.
 * @param body The lines.
 * @returns The quote.
 */
export function quoteTradeForPlayer(
  services: AppServices,
  playerId: string,
  hubId: string,
  body: TradeQuoteRequest,
): Promise<TradeQuoteResponse> {
  return quoteTrade(
    { ...hubPorts(services), tradeTrips: tradeTripQueries, config: tradeConfig(services) },
    { playerId, hubId, lines: toTradeLines(body.lines) },
  )
}

/**
 * `POST /v1/trade/trips` (`commitTradeTripForPlayer`), at the clock time, counted in the trade
 * throughput metrics.
 *
 * @param services App services.
 * @param playerId The player.
 * @param body The hub and the lines.
 * @param idempotency The idempotency key of the request, or `null`.
 * @returns The trip and the balances after the commit.
 */
export function commitTradeTrip(
  services: AppServices,
  playerId: string,
  body: TradeTripRequest,
  idempotency: IdempotentRequest<TradeTripCommitResponse> | null,
): Promise<TradeTripCommitResponse> {
  return commitTradeTripForPlayer(
    {
      ...idempotentSettleDeps(services),
      hubRepository: hubPorts(services).hubRepository,
      ledger: services.ledger,
      config: tradeConfig(services),
      newTripId: randomUUID,
      observeCommittedTrip: (trip) => countCommittedTrip(services.metrics, trip),
    },
    {
      playerId,
      effectiveAt: services.clock.now().getTime(),
      hubId: body.hub_id,
      lines: toTradeLines(body.lines),
      idempotency,
    },
  )
}

/**
 * `GET /v1/trade/trips` (`listTradeTripsForPlayer`), settled at the clock time.
 *
 * @param services App services.
 * @param playerId The player.
 * @returns The trips.
 */
export function listTradeTrips(
  services: AppServices,
  playerId: string,
): Promise<TradeTripsResponse> {
  return listTradeTripsForPlayer(
    { ...settleStationDeps(services), tradeTrips: tradeTripQueries },
    { playerId, effectiveAt: services.clock.now().getTime() },
  )
}
