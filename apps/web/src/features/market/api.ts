import {
  apiRoutes,
  type HubPriceHistoryRange,
  type HubPriceHistoryResponse,
  type TradeQuoteResponse,
  type TradeTripCommitResponse,
  type TradeTripRequest,
} from '@beltwork/contracts'
import { callRoute } from '../../api/contractClient'
import { apiErrorCodeOf } from '../../api/errors'
import { fetchWallet } from '../wallet/api'
import { toMarketHubs, toMarketTrip, type MarketSnapshot, type MarketTrip } from './marketModels'

export type MarketTradeLine = {
  resourceId: string
  side: 'sale' | 'purchase'
  quantity: number
}

/** A quote line and its limit. */
export type MarketCommitLine = MarketTradeLine & { limitTotalCredits: number }

/** A player without a station has none. */
export async function fetchTrips(): Promise<MarketTrip[]> {
  try {
    const response = await callRoute(apiRoutes.trade.listTrips)
    return response.trips.map(toMarketTrip)
  } catch (error) {
    if (apiErrorCodeOf(error) === 'station_not_found') {
      return []
    }
    throw error
  }
}

/**
 * Loads everything the market page shows, in parallel: the hubs with the Trade Dock, the trips and
 * the wallet. The hubs go to `showPartial` when they arrive, since the trips settle the station
 * first and take longer.
 */
export async function fetchMarketSnapshot(
  showPartial: (partial: MarketSnapshot) => void,
): Promise<MarketSnapshot> {
  const loadHubs = async () => {
    const hubs = toMarketHubs(await callRoute(apiRoutes.hub.listHubs))
    showPartial({ ...hubs, trips: null, wallet: null })
    return hubs
  }
  const [hubs, trips, wallet] = await Promise.all([loadHubs(), fetchTrips(), fetchWallet()])
  return { ...hubs, trips, wallet }
}

/** Loads the spot price of one hub commodity over a range. */
export function fetchPriceHistory(
  hubId: string,
  resourceId: string,
  range: HubPriceHistoryRange,
): Promise<HubPriceHistoryResponse> {
  return callRoute(apiRoutes.hub.getPriceHistory, {
    params: { hubId, resource: resourceId },
    query: { range },
  })
}

/** Asks the API to price exact lines at a hub: an estimate that binds nobody. */
export function requestQuote(
  hubId: string,
  lines: readonly MarketTradeLine[],
): Promise<TradeQuoteResponse> {
  return callRoute(apiRoutes.hub.createQuote, {
    params: { hubId },
    body: {
      lines: lines.map((line) => ({
        resource_id: line.resourceId,
        side: line.side,
        quantity: line.quantity,
      })),
    },
  })
}

/**
 * Commits a trip. The idempotency key is the one of the confirmation, so a confirmation sent twice
 * (a retry after a lost answer) commits at most one trip.
 */
export function commitTrip(
  hubId: string,
  lines: readonly MarketCommitLine[],
  idempotencyKey: string,
): Promise<TradeTripCommitResponse> {
  const body: TradeTripRequest = {
    hub_id: hubId,
    lines: lines.map((line) => ({
      resource_id: line.resourceId,
      side: line.side,
      quantity: line.quantity,
      limit_total_credits: line.limitTotalCredits,
    })),
  }
  return callRoute(apiRoutes.trade.commitTrip, { body, idempotencyKey })
}
