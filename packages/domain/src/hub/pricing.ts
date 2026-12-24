import { DomainError } from '../errors.js'
import {
  assertHubCommodityParameters,
  assertHubStock,
  assertTradeQuantity,
  hubBuysCommodity,
  type HubCommodityParameters,
} from './parameters.js'

/*
 * Price of one hub commodity (ADR-0009):
 *
 * - `spot(S) = P0 * exp(k * (1 - S / S0))`
 * - `bid(S) = spot(S) * (1 - spread / 2)` and `ask(S) = spot(S) * (1 + spread / 2)`
 * - `value(a, b)`, for `a <= b`, is the integral of the spot price from `a` to `b`
 *
 * A sale pays the floor of its value and a purchase costs the ceiling, so rounding favours the hub.
 * A price moves only when a trade moves the stock.
 */

interface TradableQuantities {
  readonly maxSale: number
  readonly maxPurchase: number
}

interface PriceRange {
  /** The bid at `maxStock`: the least the hub ever pays for a unit. */
  readonly lowestBid: number
  /** The ask at a stock of zero: the most the hub ever charges for a unit. */
  readonly highestAsk: number
}

interface LineQuote {
  /** Whole credits: the proceeds of a sale, rounded down, or the cost of a purchase, rounded up. */
  readonly totalCredits: number
  readonly stockAfter: number
  readonly spotPriceAfter: number
}

/** A line is refused as a whole and never filled in part. */
interface StockLimitRefusal {
  readonly code: 'hub_stock_limit'
  readonly maxQuantity: number
}

export type LineQuoteResult =
  ({ readonly ok: true } & LineQuote) | { readonly ok: false; readonly refusal: StockLimitRefusal }

/** `P0 * exp(k * (1 - S / S0))` */
export function spotPrice(parameters: HubCommodityParameters, stock: number): number {
  assertHubCommodityParameters(parameters)
  assertHubStock(stock)
  return rawSpotPrice(parameters, stock)
}

/** What the hub pays per unit for a very small sale. */
export function bidPrice(parameters: HubCommodityParameters, stock: number): number {
  return spotPrice(parameters, stock) * saleFactor(parameters)
}

/** What the hub charges per unit for a very small purchase. */
export function askPrice(parameters: HubCommodityParameters, stock: number): number {
  return spotPrice(parameters, stock) * purchaseFactor(parameters)
}

/**
 * The bid at `maxStock` and the ask at a stock of zero. The stock limits keep every trade inside
 * it, so the config needs no price floor or ceiling.
 */
export function priceRange(parameters: HubCommodityParameters): PriceRange {
  return {
    lowestBid: bidPrice(parameters, parameters.maxStock),
    highestAsk: askPrice(parameters, 0),
  }
}

/** A stock above `maxStock` accepts no sale and every purchase. */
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
 * `value(lower, upper)`, evaluated with `expm1` so that it does not cancel for a small difference.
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
 * Real-valued proceeds before rounding, for analysis. It checks no stock limit: a trade is priced
 * with `quoteSale`.
 */
export function saleValue(
  parameters: HubCommodityParameters,
  stock: number,
  quantity: number,
): number {
  assertTradeQuantity(quantity)
  return saleFactor(parameters) * curveValue(parameters, stock, stock + quantity)
}

/** Real-valued cost before rounding, for analysis. A trade is priced with `quotePurchase`. */
export function purchaseValue(
  parameters: HubCommodityParameters,
  stock: number,
  quantity: number,
): number {
  assertTradeQuantity(quantity)
  return purchaseFactor(parameters) * curveValue(parameters, stock - quantity, stock)
}

/**
 * Bound on the floating-point error of a real-valued total: about twice the first-order sum of the
 * rounding errors of its evaluation. A total within it of a whole number can round to either side.
 */
export function valueErrorBound(
  parameters: HubCommodityParameters,
  upperStock: number,
  value: number,
): number {
  const exponentScale = parameters.elasticity * (1 + upperStock / parameters.targetStock)
  return Math.abs(value) * Number.EPSILON * (32 + 16 * exponentScale)
}

/** `floor((1 - spread / 2) * value(S, S + q))` */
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

/** `ceil((1 + spread / 2) * value(S - q, S))` */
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
    // Far above the target stock the evaluation can underflow to zero, and the hub would give the
    // goods away.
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
