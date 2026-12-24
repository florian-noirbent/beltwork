import type { MarketHub } from './marketModels'
import { initialTripBuilderState, tripBuilderReducer, type TripBuilderState } from './tripBuilder'

/**
 * The "sell" shortcut of the station's storage panel: it opens the market page with a sale line of
 * one resource, at the closest hub that pays about the best price.
 */

/** `/market?sell=<resourceId>` */
export const MARKET_SELL_PARAM = 'sell'

export function marketSellPath(resourceId: string): string {
  return `/market?${new URLSearchParams({ [MARKET_SELL_PARAM]: resourceId }).toString()}`
}

/**
 * The share of the best bid that a closer hub must at least pay: a small loss on the price is worth
 * a shorter trip.
 */
const CLOSER_HUB_MIN_BID_PERCENT = 90

/**
 * Among the hubs that buy the resource now at a bid close to the best one, the one with the
 * shortest trip. On a tie, or without a station, the highest bid wins.
 */
export function hubForSale(hubs: readonly MarketHub[], resourceId: string): MarketHub | undefined {
  const offers = hubs.flatMap((hub) => {
    const commodity = hub.commodities.find((candidate) => candidate.resourceId === resourceId)
    return commodity === undefined ||
      commodity.maxSaleUnits === 0 ||
      commodity.bidPriceCredits === null
      ? []
      : [{ hub, bidCredits: commodity.bidPriceCredits, legMs: hub.legDurationMs ?? 0 }]
  })
  const bestBidCredits = Math.max(...offers.map((offer) => offer.bidCredits))
  return offers
    .filter((offer) => offer.bidCredits * 100 >= bestBidCredits * CLOSER_HUB_MIN_BID_PERCENT)
    .sort((one, other) => one.legMs - other.legMs || other.bidCredits - one.bidCredits)[0]?.hub
}

/** As much as the station holds, one freighter carries and the hub's stock can take. */
export function saleShortcutQuantity(
  heldUnits: number,
  cargoUnits: number,
  maxSaleUnits: number,
): number {
  return Math.max(0, Math.min(heldUnits, cargoUnits, maxSaleUnits))
}

/** One sale line of the resource, built with the builder's own reducer. */
export function saleShortcutTripBuilderState(
  tolerancePermille: number,
  resourceId: string,
  quantity: number,
): TripBuilderState {
  const withLine = tripBuilderReducer(initialTripBuilderState(tolerancePermille), {
    type: 'addLine',
    resourceId,
    side: 'sale',
  })
  const line = withLine.lines[0]
  return line === undefined
    ? withLine
    : tripBuilderReducer(withLine, { type: 'setQuantity', key: line.key, quantity })
}
