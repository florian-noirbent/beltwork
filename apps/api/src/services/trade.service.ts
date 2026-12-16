import type {
  TradeQuoteRequest,
  TradeQuoteResponse,
  TradeTripCommitResponse,
  TradeTripRequest,
  TradeTripsResponse,
} from '@beltwork/contracts'
import { marketGuardRulesFromConfig, type HubTradeTrip } from '@beltwork/domain'
import { randomUUID } from 'node:crypto'
import type { IdempotentRequest } from '../application/idempotent-command.js'
import { commitTradeTripForPlayer } from '../application/trade/commit-trade-trip.js'
import { listTradeTripsForPlayer } from '../application/trade/list-trade-trips.js'
import { quoteTrade } from '../application/trade/quote-trade.js'
import { toTradeLines, toTripLines, type TradeConfig } from '../application/trade/trade-config.js'
import { DrizzleTradeTripQueries } from '../infra/trade-trip-queries.js'
import type { AppMetrics } from '../observability/app-metrics.js'
import type { AppServices } from '../types/api.js'
import { commitDeliveryTrip } from './contract.service.js'
import { hubPorts } from './hub.service.js'
import { idempotentSettleDeps, settleStationDeps } from './station-settlement.js'

/** The trade reads of trips and stations; stateless, so one instance serves every request. */
const tradeTripQueries = new DrizzleTradeTripQueries()

/**
 * The game config of the trade use cases, from the service container.
 *
 * @param services App services.
 * @returns The hubs, the Trade Dock, the storage rules and the market guards.
 */
export function tradeConfig(
  services: Pick<AppServices, 'catalog' | 'tradeDock' | 'stationRules'>,
): TradeConfig {
  return {
    hubs: services.catalog.config.hubs,
    tradeDock: services.tradeDock,
    storage: services.stationRules.storage,
    guards: marketGuardRulesFromConfig(services.catalog.config.hubs.market_guards),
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
 * `POST /v1/hubs/:hubId/quotes` (`quoteTrade`), at the clock time, which ends the buy window.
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
    {
      playerId,
      effectiveAt: services.clock.now().getTime(),
      hubId,
      lines: toTradeLines(body.lines),
    },
  )
}

/**
 * `POST /v1/trade/trips`, at the clock time: a trip to the cycler is a delivery
 * (`commitDeliveryTripForPlayer`), and a trip to a hub a trade (`commitTradeTripForPlayer`),
 * counted in the trade throughput metrics.
 *
 * @param services App services.
 * @param playerId The player.
 * @param body The destination and the lines.
 * @param idempotency The idempotency key of the request, or `null`.
 * @returns The trip and the balances after the commit.
 */
export function commitTradeTrip(
  services: AppServices,
  playerId: string,
  body: TradeTripRequest,
  idempotency: IdempotentRequest<TradeTripCommitResponse> | null,
): Promise<TradeTripCommitResponse> {
  const lines = toTripLines(body.lines)
  if (body.destination === 'cycler') {
    return commitDeliveryTrip(services, playerId, lines, idempotency)
  }
  return commitTradeTripForPlayer(
    {
      ...idempotentSettleDeps(services),
      hubRepository: hubPorts(services).hubRepository,
      ledger: services.ledger,
      tradeTrips: tradeTripQueries,
      config: tradeConfig(services),
      newTripId: randomUUID,
      observeCommittedTrip: (trip) => countCommittedTrip(services.metrics, trip),
    },
    {
      playerId,
      effectiveAt: services.clock.now().getTime(),
      hubId: body.hub_id,
      lines,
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
