import { DomainError } from '../errors.js'

/**
 * Pricing parameters of one commodity at one hub (section 12 of the roadmap, "Hub market design",
 * point 1). The config gives them per hub and commodity, so one commodity has a different price at
 * each hub. The current stock is not a parameter: it is runtime state, passed beside them.
 */
export interface HubCommodityParameters {
  /** `target_stock` (S0): the stock at which the spot price equals `basePrice`. Whole, at least 1. */
  readonly targetStock: number
  /** `max_stock` (S_max): the hub buys nothing that would take its stock above it. Whole, at least 1. */
  readonly maxStock: number
  /** `base_price` (P0): spot price at `targetStock`, in credits per unit. Finite, above zero. */
  readonly basePrice: number
  /** `elasticity` (k): how fast the spot price moves with the stock. Finite, above zero. */
  readonly elasticity: number
  /** `spread`: `ask - bid` as a fraction of the spot price. Finite, in `[0, 2)`. */
  readonly spread: number
  /**
   * `hub_buys`: whether the hub buys the commodity. Absent means true. False makes it a good that
   * the hub sells and never buys (ADR-0009, section 1, amendment of 2026-12-15): the hub can still
   * buy nothing of it (`tradableQuantities`), and `quoteTrip` refuses a sale line of it with
   * `commodity_not_traded`. It does not change any price.
   */
  readonly hubBuys?: boolean
}

/**
 * Whether the hub buys a commodity: `hubBuys`, true when absent.
 *
 * @param parameters Parameters of the commodity at this hub.
 * @returns `false` only when `hubBuys` is `false`.
 */
export function hubBuysCommodity(parameters: HubCommodityParameters): boolean {
  return parameters.hubBuys !== false
}

/**
 * Checks that each parameter of a hub commodity is in its range. `maxStock` may lie below
 * `targetStock`: the pricing is defined for it, and the config schema is what requires
 * `target_stock < max_stock`. The ranges do not bound the size of a price: with an elasticity, a
 * base price or a stock hundreds of times the target stock, far beyond any config, the evaluation
 * overflows, and a quote then throws.
 *
 * @param parameters Parameters to check.
 * @throws DomainError `invalid_hub_parameters` when one is out of range.
 */
export function assertHubCommodityParameters(parameters: HubCommodityParameters): void {
  const { targetStock, maxStock, basePrice, elasticity, spread } = parameters
  if (!Number.isSafeInteger(targetStock) || targetStock < 1) {
    throw invalidParameter('targetStock must be a whole number of at least 1', targetStock)
  }
  if (!Number.isSafeInteger(maxStock) || maxStock < 1) {
    throw invalidParameter('maxStock must be a whole number of at least 1', maxStock)
  }
  if (!Number.isFinite(basePrice) || basePrice <= 0) {
    throw invalidParameter('basePrice must be a finite number above zero', basePrice)
  }
  if (!Number.isFinite(elasticity) || elasticity <= 0) {
    throw invalidParameter('elasticity must be a finite number above zero', elasticity)
  }
  if (!Number.isFinite(spread) || spread < 0 || spread >= 2) {
    throw invalidParameter('spread must be a finite number in [0, 2)', spread)
  }
  const { hubBuys } = parameters
  if (hubBuys !== undefined && typeof hubBuys !== 'boolean') {
    throw new DomainError(
      'invalid_hub_parameters',
      `hubBuys must be a boolean when given, got ${String(hubBuys)}`,
    )
  }
}

/**
 * Checks a hub stock: a whole number of units, at least zero. A stock above `maxStock` is valid
 * (a retune can lower `maxStock` below the stock, and the stock is never cut).
 *
 * @param stock Stock to check.
 * @throws DomainError `invalid_hub_parameters` when it is not a whole number of at least zero.
 */
export function assertHubStock(stock: number): void {
  if (!Number.isSafeInteger(stock) || stock < 0) {
    throw invalidParameter('stock must be a whole number of at least zero', stock)
  }
}

/**
 * Checks the quantity of a trade line: a whole number of units, at least 1.
 *
 * @param quantity Quantity to check.
 * @throws DomainError `invalid_trade_input` when it is not a whole number of at least 1.
 */
export function assertTradeQuantity(quantity: number): void {
  if (!Number.isSafeInteger(quantity) || quantity < 1) {
    throw new DomainError(
      'invalid_trade_input',
      `quantity must be a whole number of at least 1, got ${String(quantity)}`,
    )
  }
}

function invalidParameter(message: string, value: number): DomainError<'invalid_hub_parameters'> {
  return new DomainError('invalid_hub_parameters', `${message}, got ${String(value)}`)
}
