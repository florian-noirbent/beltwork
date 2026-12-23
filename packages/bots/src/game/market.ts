import type { Hub, HubCommodity } from '@beltwork/contracts'
import {
  quotePurchase,
  quoteTrip,
  type HubCommodityParameters,
  type HubState,
  type TradeLine,
  type TripQuote,
} from '@beltwork/domain'
import type { GameRules } from './rules.js'
import { permille } from './units.js'
import type { GameView } from './view.js'

/** The commodity a hub trades of a resource, or `undefined`. */
export function commodityOf(hub: Hub, resource: string): HubCommodity | undefined {
  return hub.commodities.find((commodity) => commodity.resource_id === resource)
}

/** The pricing parameters of a commodity, as the hub pricing of the domain reads them. */
export function pricingOf(commodity: HubCommodity): HubCommodityParameters {
  return {
    targetStock: commodity.target_stock_units,
    maxStock: commodity.max_stock_units,
    basePrice: commodity.base_price_credits,
    elasticity: commodity.elasticity,
    spread: commodity.spread,
    hubBuys: commodity.hub_buys,
  }
}

/** The hub that pays the most now for a resource, among those with room for `units` more. */
export function bestBid(
  view: GameView,
  resource: string,
  units: number,
): { readonly hub: Hub; readonly bid: number } | null {
  let best: { readonly hub: Hub; readonly bid: number } | null = null
  for (const hub of view.hubs.hubs) {
    const commodity = commodityOf(hub, resource)
    const bid = commodity?.bid_price_credits ?? null
    if (commodity === undefined || bid === null || commodity.max_sale_units < units) {
      continue
    }
    if (bid > (best?.bid ?? 0)) {
      best = { hub, bid }
    }
  }
  return best
}

/** The hub that sells a resource for the least now, among those with a unit in stock. */
export function bestAsk(
  view: GameView,
  resource: string,
): { readonly hub: Hub; readonly ask: number } | null {
  let best: { readonly hub: Hub; readonly ask: number } | null = null
  for (const hub of view.hubs.hubs) {
    const commodity = commodityOf(hub, resource)
    if (commodity === undefined || commodity.max_purchase_units === 0) {
      continue
    }
    if (commodity.ask_price_credits < (best?.ask ?? Infinity)) {
      best = { hub, ask: commodity.ask_price_credits }
    }
  }
  return best
}

/** The cost of a purchase at a hub, or `Infinity` when its stock is smaller. */
export function purchaseCost(commodity: HubCommodity, units: number): number {
  const quote = quotePurchase(pricingOf(commodity), commodity.stock_units, units)
  return quote.ok ? quote.totalCredits : Infinity
}

/** Prices the lines of a trip as the commit does, or `null` when the hub would refuse them. */
export function priceTrip(view: GameView, hub: Hub, lines: readonly TradeLine[]): TripQuote | null {
  if (lines.length === 0) {
    return null
  }
  const state: HubState = new Map(
    hub.commodities.map((commodity) => [
      commodity.resource_id,
      { parameters: pricingOf(commodity), stock: commodity.stock_units },
    ]),
  )
  const result = quoteTrip(state, lines, view.hubs.trade_dock?.commission_rate ?? 0)
  return result.ok ? result.quote : null
}

/** The limits of the lines of a trip: the quote, worse by the default price tolerance. */
export function tripLines(rules: GameRules, quote: TripQuote) {
  const tolerance = permille(rules.catalog.config.hubs.default_price_tolerance_permille)
  return quote.lines.map((line) => ({
    resource_id: line.resourceId,
    side: line.side,
    quantity: line.quantity,
    limit_total_credits:
      line.side === 'sale'
        ? Math.floor(line.totalCredits * (1 - tolerance))
        : Math.ceil(line.totalCredits * (1 + tolerance)),
  }))
}
