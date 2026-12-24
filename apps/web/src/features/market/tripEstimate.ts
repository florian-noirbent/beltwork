import { quoteTrip, type HubState, type TripQuote } from '@beltwork/domain'
import type { MarketTradeLine } from './api'
import type { MarketHub, MarketTrip } from './marketModels'

/**
 * The live estimate of the trip builder, computed in the browser with the function the quote route
 * calls, on the stocks of the last `GET /v1/hubs`. It needs no request per keystroke, and the
 * commit prices the lines again under the hub lock.
 */

export type TripEstimate =
  | { readonly kind: 'empty' }
  | { readonly kind: 'priced'; readonly quote: TripQuote }
  /** With the largest quantity of each line that fits. */
  | { readonly kind: 'stock_limit'; readonly maxQuantities: ReadonlyMap<string, number> }
  /** A commodity the hub does not trade, or a sale of one it does not buy. */
  | { readonly kind: 'not_traded'; readonly resourceIds: readonly string[] }
  /** Sale lines that would pay nothing once the commission is taken. */
  | { readonly kind: 'zero_proceeds'; readonly resourceIds: readonly string[] }

export function hubStateOf(hub: MarketHub): HubState {
  return new Map(
    hub.commodities.map((commodity) => [
      commodity.resourceId,
      { parameters: commodity.parameters, stock: commodity.stockUnits },
    ]),
  )
}

export function estimateTrip(
  hub: MarketHub,
  lines: readonly MarketTradeLine[],
  commissionRate: number,
): TripEstimate {
  const filled = lines.filter((line) => Number.isSafeInteger(line.quantity) && line.quantity >= 1)
  if (filled.length === 0) {
    return { kind: 'empty' }
  }
  const result = quoteTrip(hubStateOf(hub), filled, commissionRate)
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
      // The lines carry no limit and no delivery, so no other refusal can occur.
      throw new Error(`unexpected refusal of an estimate: ${result.refusal.code}`)
  }
}

/**
 * The estimate of a line adjusted by the price tolerance in the player's disfavour, so that a small
 * move of the price does not refuse the trip (ADR-0009, section 3). Whole numbers keep the
 * arithmetic exact.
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

/** The goods sold out, the goods bought back. */
type CargoLoad = {
  outboundUnits: number
  returnUnits: number
}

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

export function activeTripCount(trips: readonly MarketTrip[]): number {
  return trips.filter((trip) => trip.phase !== 'completed').length
}
