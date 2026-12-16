import { quoteTrip, type HubState, type TripQuote } from '@beltwork/domain'
import type { MarketTradeLine } from './api'
import type { MarketHub, MarketTrip } from './marketModels'

/**
 * The live estimate of the trip builder, computed in the browser with the hub pricing of
 * `@beltwork/domain` (`quoteTrip`), on the stocks and parameters of the last `GET /v1/hubs`. It is
 * the price the quote route gives for the same stocks, so it needs no request per keystroke. Like
 * every price before a commit, it binds nobody (ADR-0009, section 3): the quote route confirms it,
 * and the commit prices the lines again under the hub lock. It applies the hub's stock limits and
 * refuses a sale that pays nothing, but not the market guards of ADR-0013 (the largest line and the
 * player's buy cap): the browser does not know the player's recent purchases, so the quote route
 * reports those.
 */

/** The estimate of a trip, or why the hub would refuse it. */
export type TripEstimate =
  | { readonly kind: 'empty' }
  | { readonly kind: 'priced'; readonly quote: TripQuote }
  /** Lines that do not fit the hub's stock, each with the largest quantity of its side that fits. */
  | { readonly kind: 'stock_limit'; readonly maxQuantities: ReadonlyMap<string, number> }
  /** Lines of a commodity the hub does not trade, or a sale of one it does not buy. */
  | { readonly kind: 'not_traded'; readonly resourceIds: readonly string[] }
  /** Sale lines that would pay nothing once the commission is taken. */
  | { readonly kind: 'zero_proceeds'; readonly resourceIds: readonly string[] }

/**
 * The hub state of the domain pricing, built from a hub of the market feed.
 *
 * @param hub The hub.
 * @returns Its commodities by resource id, with their parameters and stocks.
 */
export function hubStateOf(hub: MarketHub): HubState {
  return new Map(
    hub.commodities.map((commodity) => [
      commodity.resourceId,
      { parameters: commodity.parameters, stock: commodity.stockUnits },
    ]),
  )
}

/**
 * Prices the lines of a trip at a hub, as the quote route would on the same stocks.
 *
 * @param hub The hub, from the market feed.
 * @param lines The lines; those with a quantity below 1 are left out, as not filled in yet. Each
 *   commodity appears at most once.
 * @param commissionRate The commission rate of a sale at the player's Trade Dock level.
 * @returns The estimate, `empty` when no line has a quantity, or the refusal of the hub.
 */
export function estimateTrip(
  hub: MarketHub,
  lines: readonly MarketTradeLine[],
  commissionRate: number,
): TripEstimate {
  const filled = lines.filter((line) => Number.isSafeInteger(line.quantity) && line.quantity >= 1)
  if (filled.length === 0) {
    return { kind: 'empty' }
  }
  const result = quoteTrip(hubStateOf(hub), filled, commissionRate, null)
  if (result.ok) {
    return { kind: 'priced', quote: result.quote }
  }
  switch (result.refusal.code) {
    case 'hub_stock_limit':
      return {
        kind: 'stock_limit',
        maxQuantities: new Map(
          result.refusal.lines.map((line) => [line.resourceId, line.maxQuantity]),
        ),
      }
    case 'commodity_not_traded':
      return { kind: 'not_traded', resourceIds: result.refusal.resourceIds }
    case 'zero_proceeds':
      return { kind: 'zero_proceeds', resourceIds: result.refusal.resourceIds }
    default:
      // The lines carry no limit and no delivery, and no guards are given, so no other refusal
      // can occur.
      throw new Error(`unexpected refusal of an estimate: ${result.refusal.code}`)
  }
}

/**
 * The `limit_total_credits` of a line: its estimate adjusted by the price tolerance, in the
 * player's disfavour, so that a small move of the price between the estimate and the commit does
 * not refuse the trip (ADR-0009, section 3). A sale accepts proceeds down to
 * `floor(estimate * (1000 - tolerance) / 1000)`, a purchase a cost up to
 * `ceil(estimate * (1000 + tolerance) / 1000)`. The arithmetic is on whole numbers, so it is exact.
 *
 * @param side The side of the line.
 * @param estimateCredits The estimated total of the line, whole credits.
 * @param tolerancePermille The tolerance in thousandths, a whole number in `[0, 1000)`.
 * @returns Whole credits, at least zero.
 */
export function limitTotalCredits(
  side: 'sale' | 'purchase',
  estimateCredits: number,
  tolerancePermille: number,
): number {
  return side === 'sale'
    ? Math.floor((estimateCredits * (1000 - tolerancePermille)) / 1000)
    : Math.ceil((estimateCredits * (1000 + tolerancePermille)) / 1000)
}

/** The units each leg of a trip carries: the goods sold out, the goods bought back. */
export type CargoLoad = {
  outboundUnits: number
  returnUnits: number
}

/**
 * The units each leg of a trip carries.
 *
 * @param lines The lines of the trip.
 * @returns The sum of the sale quantities and the sum of the purchase quantities.
 */
export function cargoLoad(lines: readonly MarketTradeLine[]): CargoLoad {
  let outboundUnits = 0
  let returnUnits = 0
  for (const line of lines) {
    const units = Number.isSafeInteger(line.quantity) && line.quantity > 0 ? line.quantity : 0
    if (line.side === 'sale') {
      outboundUnits += units
    } else {
      returnUnits += units
    }
  }
  return { outboundUnits, returnUnits }
}

/**
 * How many freighters are away: the trips that are not completed.
 *
 * @param trips The player's trips.
 * @returns The number of active trips.
 */
export function activeTripCount(trips: readonly MarketTrip[]): number {
  return trips.filter((trip) => trip.phase !== 'completed').length
}
