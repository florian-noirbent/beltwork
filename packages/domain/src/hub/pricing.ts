import { DomainError } from '../errors.js'
import {
  assertHubCommodityParameters,
  assertHubStock,
  assertTradeQuantity,
  hubBuysCommodity,
  type HubCommodityParameters,
} from './parameters.js'

/*
 * Price of one hub commodity, point 2 of the hub market design (section 12 of the roadmap):
 *
 *   spot(S)     = P0 * exp(k * (1 - S / S0))
 *   bid(S)      = spot(S) * (1 - spread / 2)
 *   ask(S)      = spot(S) * (1 + spread / 2)
 *   value(a, b) = (P0 * S0 / k) * (exp(k * (1 - a / S0)) - exp(k * (1 - b / S0)))   for a <= b
 *
 * A sale of q units moves the stock from S to S + q and pays floor((1 - spread / 2) * value(S, S + q)).
 * A purchase moves it from S to S - q and costs ceil((1 + spread / 2) * value(S - q, S)). Stocks
 * and quantities are whole numbers and their arithmetic is exact. Only the price is evaluated in
 * floating point, and it is rounded to whole credits at once, in the hub's favour. No function
 * here takes a time: a price moves only when a trade moves the stock (D21).
 */

/** The most a player can trade with the hub at its current stock, in units. */
export interface TradableQuantities {
  /**
   * Largest sale the hub still accepts: `max(0, maxStock - stock)`. Zero above `maxStock`, and
   * always zero for a commodity the hub does not buy (`hubBuys` false).
   */
  readonly maxSale: number
  /** Largest purchase the hub still accepts: the whole stock. */
  readonly maxPurchase: number
}

/** The prices a hub can ever pay or charge for a unit of one commodity, in credits per unit. */
export interface PriceRange {
  /** The bid at `maxStock`: the least the hub ever pays for a unit. */
  readonly lowestBid: number
  /** The ask at a stock of zero: the most the hub ever charges for a unit. */
  readonly highestAsk: number
}

/** A priced sale or purchase of one commodity. */
export interface LineQuote {
  /** Whole credits: the proceeds of a sale, rounded down, or the cost of a purchase, rounded up. */
  readonly totalCredits: number
  /** The hub's stock after the trade. */
  readonly stockAfter: number
  /** The spot price at `stockAfter`, in credits per unit. */
  readonly spotPriceAfter: number
}

/**
 * The hub refuses a line that would take its stock above `maxStock` (a sale) or below zero (a
 * purchase). The line is refused as a whole and never filled in part.
 */
export interface StockLimitRefusal {
  readonly code: 'hub_stock_limit'
  /** The largest quantity of this side that fits: `maxSale` or `maxPurchase` of `tradableQuantities`. */
  readonly maxQuantity: number
}

/** A quote for one line, or the stock limit that refuses it. */
export type LineQuoteResult =
  ({ readonly ok: true } & LineQuote) | { readonly ok: false; readonly refusal: StockLimitRefusal }

/**
 * Spot price of a commodity at a stock: `P0 * exp(k * (1 - S / S0))`. It falls as the stock rises
 * and equals `basePrice` exactly at `targetStock`.
 *
 * @param parameters Pricing parameters of the commodity at this hub.
 * @param stock Hub stock, a whole number of at least zero. It may lie above `maxStock`.
 * @returns Credits per unit, above zero. With an elasticity far beyond any config (an exponent
 *   beyond about 700) it overflows to `Infinity` or underflows to zero.
 * @throws DomainError `invalid_hub_parameters` for parameters or a stock out of range.
 */
export function spotPrice(parameters: HubCommodityParameters, stock: number): number {
  assertHubCommodityParameters(parameters)
  assertHubStock(stock)
  return rawSpotPrice(parameters, stock)
}

/**
 * Bid at a stock: what the hub pays per unit for a very small sale, `spot * (1 - spread / 2)`.
 *
 * @param parameters Pricing parameters of the commodity at this hub.
 * @param stock Hub stock, a whole number of at least zero.
 * @returns Credits per unit, above zero.
 * @throws DomainError `invalid_hub_parameters` for parameters or a stock out of range.
 */
export function bidPrice(parameters: HubCommodityParameters, stock: number): number {
  return spotPrice(parameters, stock) * saleFactor(parameters)
}

/**
 * Ask at a stock: what the hub charges per unit for a very small purchase,
 * `spot * (1 + spread / 2)`.
 *
 * @param parameters Pricing parameters of the commodity at this hub.
 * @param stock Hub stock, a whole number of at least zero.
 * @returns Credits per unit, above zero.
 * @throws DomainError `invalid_hub_parameters` for parameters or a stock out of range.
 */
export function askPrice(parameters: HubCommodityParameters, stock: number): number {
  return spotPrice(parameters, stock) * purchaseFactor(parameters)
}

/**
 * The price range shown for a commodity: the bid at `maxStock` and the ask at a stock of zero.
 * The stock limits keep every trade inside it, so the config needs no price floor or ceiling.
 *
 * @param parameters Pricing parameters of the commodity at this hub.
 * @returns The lowest bid and the highest ask, in credits per unit.
 * @throws DomainError `invalid_hub_parameters` for parameters out of range.
 */
export function priceRange(parameters: HubCommodityParameters): PriceRange {
  return {
    lowestBid: bidPrice(parameters, parameters.maxStock),
    highestAsk: askPrice(parameters, 0),
  }
}

/**
 * The largest sale and the largest purchase the hub accepts at a stock. A stock above `maxStock`
 * (possible after a retune lowered it) accepts no sale and every purchase up to the stock. A
 * commodity whose `hubBuys` is false accepts no sale at any stock, and purchases as usual.
 *
 * @param parameters Pricing parameters of the commodity at this hub.
 * @param stock Hub stock, a whole number of at least zero.
 * @returns Quantities in whole units.
 * @throws DomainError `invalid_hub_parameters` for parameters or a stock out of range.
 */
export function tradableQuantities(
  parameters: HubCommodityParameters,
  stock: number,
): TradableQuantities {
  assertHubCommodityParameters(parameters)
  assertHubStock(stock)
  const maxSale = hubBuysCommodity(parameters) ? Math.max(0, parameters.maxStock - stock) : 0
  return { maxSale, maxPurchase: stock }
}

/**
 * `value(lower, upper)`: the integral of the spot price from one stock to a higher one, in
 * credits. It is evaluated as
 * `(P0 * S0 / k) * exp(k * (1 - upper / S0)) * expm1(k * (upper - lower) / S0)`, which does not
 * cancel for a small difference. It is additive: `value(a, c) = value(a, b) + value(b, c)`, up to
 * `valueErrorBound`.
 *
 * @param parameters Pricing parameters of the commodity at this hub.
 * @param lower Lower stock, a whole number of at least zero.
 * @param upper Upper stock, a whole number of at least `lower`.
 * @returns Credits, at least zero. Zero when `lower` equals `upper`.
 * @throws DomainError `invalid_hub_parameters` for parameters or stocks out of range, or when
 *   `upper` is below `lower`.
 */
export function curveValue(
  parameters: HubCommodityParameters,
  lower: number,
  upper: number,
): number {
  assertHubCommodityParameters(parameters)
  assertHubStock(lower)
  assertHubStock(upper)
  if (upper < lower) {
    throw new DomainError(
      'invalid_hub_parameters',
      `upper stock ${String(upper)} is below lower stock ${String(lower)}`,
    )
  }
  return rawCurveValue(parameters, lower, upper)
}

/**
 * Real-valued proceeds of a sale before rounding: `(1 - spread / 2) * value(S, S + q)`. The sale
 * pays its floor. Stock limits are not checked: this is the curve, for tests, the harness and
 * analysis. A trade is priced with `quoteSale`.
 *
 * @param parameters Pricing parameters of the commodity at this hub.
 * @param stock Hub stock before the sale, a whole number of at least zero.
 * @param quantity Units sold, a whole number of at least 1.
 * @returns Credits, above zero.
 * @throws DomainError `invalid_hub_parameters` or `invalid_trade_input` for inputs out of range.
 */
export function saleValue(
  parameters: HubCommodityParameters,
  stock: number,
  quantity: number,
): number {
  assertTradeQuantity(quantity)
  return saleFactor(parameters) * curveValue(parameters, stock, stock + quantity)
}

/**
 * Real-valued cost of a purchase before rounding: `(1 + spread / 2) * value(S - q, S)`. The
 * purchase costs its ceiling. Stock limits are not checked beyond the stock staying at least
 * zero: this is the curve, for tests, the harness and analysis. A trade is priced with
 * `quotePurchase`.
 *
 * @param parameters Pricing parameters of the commodity at this hub.
 * @param stock Hub stock before the purchase, a whole number of at least `quantity`.
 * @param quantity Units bought, a whole number of at least 1.
 * @returns Credits, above zero.
 * @throws DomainError `invalid_hub_parameters` or `invalid_trade_input` for inputs out of range.
 */
export function purchaseValue(
  parameters: HubCommodityParameters,
  stock: number,
  quantity: number,
): number {
  assertTradeQuantity(quantity)
  return purchaseFactor(parameters) * curveValue(parameters, stock - quantity, stock)
}

/**
 * Bound on the floating-point error of a real-valued total (`curveValue`, `saleValue` or
 * `purchaseValue`): the computed number lies within this many credits of the exact one. It
 * follows from the operations of the evaluation, each rounded to the nearest double, with `exp`
 * and `expm1` accurate to one unit in the last place, and is about twice the first-order sum of
 * their errors: `value * EPSILON * (32 + 16 * k * (1 + upper / S0))`. With the example parameters
 * of the design and stocks up to `maxStock` it is below `1e-13` times the value, so it is far
 * below one credit, but it is not zero. A total that lies within it of a whole number can
 * therefore round to either side, which the splitting bound of the design allows for. The bound
 * grows with the total and reaches a thousandth of a credit for a total of about `1e10` credits
 * and one credit near `1e13`: above that size a total is no longer exact to the credit. It does not
 * hold for results so small that they lose precision (below about `1e-300` credits).
 *
 * @param parameters Pricing parameters of the commodity at this hub.
 * @param upperStock The higher stock of the evaluation: `S + q` for a sale, `S` for a purchase.
 * @param value The computed total, in credits.
 * @returns Credits, at least zero.
 */
export function valueErrorBound(
  parameters: HubCommodityParameters,
  upperStock: number,
  value: number,
): number {
  const exponentScale = parameters.elasticity * (1 + upperStock / parameters.targetStock)
  return Math.abs(value) * Number.EPSILON * (32 + 16 * exponentScale)
}

/**
 * Prices a sale of `quantity` units to the hub: `floor((1 - spread / 2) * value(S, S + q))`. A sale
 * that would take the stock above `maxStock` is refused as a whole with `hub_stock_limit` and the
 * largest quantity that fits, which is zero when the stock is already at or above `maxStock`. A
 * sale of a commodity the hub does not buy (`hubBuys` false) is refused the same way, with zero:
 * `quoteTrip` refuses such a line earlier, with `commodity_not_traded`.
 *
 * @param parameters Pricing parameters of the commodity at this hub.
 * @param stock Hub stock before the sale, a whole number of at least zero.
 * @param quantity Units sold, a whole number of at least 1.
 * @returns The proceeds, the stock after and the spot price after, or the refusal.
 * @throws DomainError `invalid_hub_parameters` or `invalid_trade_input` for inputs out of range.
 */
export function quoteSale(
  parameters: HubCommodityParameters,
  stock: number,
  quantity: number,
): LineQuoteResult {
  const { maxSale } = tradableQuantities(parameters, stock)
  assertTradeQuantity(quantity)
  if (quantity > maxSale) {
    return { ok: false, refusal: { code: 'hub_stock_limit', maxQuantity: maxSale } }
  }
  const stockAfter = stock + quantity
  return {
    ok: true,
    totalCredits: wholeCredits(Math.floor(saleValue(parameters, stock, quantity))),
    stockAfter,
    spotPriceAfter: rawSpotPrice(parameters, stockAfter),
  }
}

/**
 * Prices a purchase of `quantity` units from the hub: `ceil((1 + spread / 2) * value(S - q, S))`.
 * A purchase of more than the stock is refused as a whole with `hub_stock_limit` and the stock as
 * the largest quantity that fits. A stock above `maxStock` sells as usual. A purchase never costs
 * less than one credit.
 *
 * @param parameters Pricing parameters of the commodity at this hub.
 * @param stock Hub stock before the purchase, a whole number of at least zero.
 * @param quantity Units bought, a whole number of at least 1.
 * @returns The cost, the stock after and the spot price after, or the refusal.
 * @throws DomainError `invalid_hub_parameters` or `invalid_trade_input` for inputs out of range.
 */
export function quotePurchase(
  parameters: HubCommodityParameters,
  stock: number,
  quantity: number,
): LineQuoteResult {
  const { maxPurchase } = tradableQuantities(parameters, stock)
  assertTradeQuantity(quantity)
  if (quantity > maxPurchase) {
    return { ok: false, refusal: { code: 'hub_stock_limit', maxQuantity: maxPurchase } }
  }
  const stockAfter = stock - quantity
  return {
    ok: true,
    // The exact cost is above zero, so its ceiling is at least 1. Far above the target stock the
    // evaluation can underflow to zero, and the hub would give the goods away.
    totalCredits: wholeCredits(Math.max(1, Math.ceil(purchaseValue(parameters, stock, quantity)))),
    stockAfter,
    spotPriceAfter: rawSpotPrice(parameters, stockAfter),
  }
}

function saleFactor(parameters: HubCommodityParameters): number {
  return 1 - parameters.spread / 2
}

function purchaseFactor(parameters: HubCommodityParameters): number {
  return 1 + parameters.spread / 2
}

function rawSpotPrice(parameters: HubCommodityParameters, stock: number): number {
  const { basePrice, elasticity, targetStock } = parameters
  return basePrice * Math.exp(elasticity * (1 - stock / targetStock))
}

function rawCurveValue(parameters: HubCommodityParameters, lower: number, upper: number): number {
  const { basePrice, elasticity, targetStock } = parameters
  return (
    ((basePrice * targetStock) / elasticity) *
    Math.exp(elasticity * (1 - upper / targetStock)) *
    Math.expm1((elasticity * (upper - lower)) / targetStock)
  )
}

/** Credits are whole numbers within the safe integer range, so ledger sums stay exact. */
function wholeCredits(credits: number): number {
  if (!Number.isSafeInteger(credits)) {
    throw new DomainError(
      'invalid_hub_parameters',
      `a trade total of ${String(credits)} credits is not a safe whole number`,
    )
  }
  return credits
}
