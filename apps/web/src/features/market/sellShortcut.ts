import type { MarketHub } from './marketModels'
import { initialTripBuilderState, tripBuilderReducer, type TripBuilderState } from './tripBuilder'

/**
 * The "sell" shortcut of the station's storage panel: it opens the market page with a sale line of
 * one resource (`/market?sell=<resourceId>`), at the hub that pays the most for it.
 */

/** The query parameter that names the resource the market page opens a sale of. */
export const MARKET_SELL_PARAM = 'sell'

/**
 * The address of the market page with a sale of a resource.
 *
 * @param resourceId The resource to sell.
 * @returns The path with its query string.
 */
export function marketSellPath(resourceId: string): string {
  return `/market?${new URLSearchParams({ [MARKET_SELL_PARAM]: resourceId }).toString()}`
}

/**
 * The hub the sell shortcut opens: among the hubs that buy the resource now (their stock is not
 * full), the one with the highest bid estimate; the first of them on a tie.
 *
 * @param hubs The hubs of the market.
 * @param resourceId The resource to sell.
 * @returns The hub, or `undefined` when no hub buys the resource now.
 */
export function hubForSale(hubs: readonly MarketHub[], resourceId: string): MarketHub | undefined {
  let best: { hub: MarketHub; bidCredits: number } | undefined
  for (const hub of hubs) {
    const commodity = hub.commodities.find((candidate) => candidate.resourceId === resourceId)
    if (
      commodity === undefined ||
      commodity.maxSaleUnits === 0 ||
      commodity.bidPriceCredits === null
    ) {
      continue
    }
    if (best === undefined || commodity.bidPriceCredits > best.bidCredits) {
      best = { hub, bidCredits: commodity.bidPriceCredits }
    }
  }
  return best?.hub
}

/**
 * The quantity the sell shortcut fills in: as much as the station holds, one freighter carries and
 * the hub's stock can take.
 *
 * @param heldUnits Units the station holds.
 * @param cargoUnits Units one leg of a freighter carries.
 * @param maxSaleUnits Units the hub buys before its stock is full.
 * @returns A whole number of at least zero.
 */
export function saleShortcutQuantity(
  heldUnits: number,
  cargoUnits: number,
  maxSaleUnits: number,
): number {
  return Math.max(0, Math.min(heldUnits, cargoUnits, maxSaleUnits))
}

/**
 * The first state of a trip builder opened by the sell shortcut: one sale line of the resource with
 * the given quantity, built with the builder's own reducer.
 *
 * @param tolerancePermille The default tolerance, from the catalog.
 * @param resourceId The resource to sell.
 * @param quantity The quantity of the line (`saleShortcutQuantity`).
 * @returns The state.
 */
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
