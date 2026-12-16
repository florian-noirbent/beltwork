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
import {
  toMarketHubs,
  toMarketTrip,
  toMarketWallet,
  type MarketSnapshot,
  type MarketTrip,
  type MarketWallet,
} from './marketModels'

/**
 * The calls of the market page. Each response is parsed with its route contract (see
 * `api/contractClient.ts` for the errors these throw).
 */

/** One line of a quote or of a trip, as the trip builder sends it. */
export type MarketTradeLine = {
  resourceId: string
  side: 'sale' | 'purchase'
  quantity: number
}

/** A line of a trip commit: a quote line and its limit. */
export type MarketCommitLine = MarketTradeLine & { limitTotalCredits: number }

/**
 * Loads the player's trips. A player without a station has none.
 *
 * @returns The trips, newest launch first.
 */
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
 * Loads the player's balances. A player created before the ledger has no wallet.
 *
 * @returns The balances, or `null` when the player has no wallet.
 */
export async function fetchWallet(): Promise<MarketWallet | null> {
  try {
    return toMarketWallet(await callRoute(apiRoutes.wallet.getWallet))
  } catch (error) {
    if (apiErrorCodeOf(error) === 'wallet_not_found') {
      return null
    }
    throw error
  }
}

/**
 * Loads everything the market page polls, in parallel: the hubs with the Trade Dock, the trips and
 * the wallet.
 *
 * @returns The snapshot.
 */
export async function fetchMarketSnapshot(): Promise<MarketSnapshot> {
  const [hubs, trips, wallet] = await Promise.all([
    callRoute(apiRoutes.hub.listHubs),
    fetchTrips(),
    fetchWallet(),
  ])
  return { ...toMarketHubs(hubs), trips, wallet }
}

/**
 * Loads the spot price of one hub commodity over a range.
 *
 * @param hubId The hub.
 * @param resourceId The commodity.
 * @param range The range.
 * @returns The parsed body.
 */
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

/**
 * Asks the API to price exact lines at a hub: an estimate that binds nobody.
 *
 * @param hubId The hub.
 * @param lines The lines, each commodity at most once.
 * @returns The parsed quote.
 */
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
 *
 * @param hubId The hub.
 * @param lines The lines with their limits.
 * @param idempotencyKey The key of the confirmation.
 * @returns The trip as committed and the balances after it.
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
