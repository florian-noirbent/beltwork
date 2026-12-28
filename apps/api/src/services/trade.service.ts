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
import { toTradeLines, toTripLines, type TradeConfig } from '../application/trade/trade-config.js'
import { DrizzleTradeTripQueries } from '../infra/trade-trip-queries.js'
import type { AppMetrics } from '../observability/app-metrics.js'
import type { AppServices } from '../types/api.js'
import { commitDeliveryTrip } from './contract.service.js'
import { hubPorts } from './hub.service.js'
import { idempotentSettleDeps, settleStationDeps } from './station-settlement.js'

const tradeTripQueries = new DrizzleTradeTripQueries()

function tradeConfig(
  services: Pick<AppServices, 'catalog' | 'tradeDock' | 'stationRules'>,
): TradeConfig {
  return {
    hubs: services.catalog.config.hubs,
    tradeDock: services.tradeDock,
    storage: services.stationRules.storage,
    vip: services.stationRules.vip,
  }
}

function countCommittedTrip(metrics: AppMetrics, trip: HubTradeTrip): void {
  metrics.tradeTripsCommitted.inc({ hub_id: trip.hubId })
  for (const line of trip.lines) {
    metrics.tradeUnits.inc({ hub_id: trip.hubId, side: line.side }, line.quantity)
  }
}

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
      at: services.clock.now().getTime(),
      hubId,
      lines: toTradeLines(body.lines),
    },
  )
}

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

export function listTradeTrips(
  services: AppServices,
  playerId: string,
): Promise<TradeTripsResponse> {
  return listTradeTripsForPlayer(
    { ...settleStationDeps(services), tradeTrips: tradeTripQueries },
    { playerId, effectiveAt: services.clock.now().getTime() },
  )
}
