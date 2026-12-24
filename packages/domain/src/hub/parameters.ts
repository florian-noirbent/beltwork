import { DomainError } from '../errors.js'

/**
 * Pricing parameters of one commodity at one hub. The current stock is runtime state, passed beside
 * them.
 */
export interface HubCommodityParameters {
  /** `S0`: the stock at which the spot price equals `basePrice`. */
  readonly targetStock: number
  /** The hub buys nothing that would take its stock above it. */
  readonly maxStock: number
  /** `P0`, in credits per unit. */
  readonly basePrice: number
  /** `k`: how fast the spot price moves with the stock. */
  readonly elasticity: number
  /** `ask - bid` as a fraction of the spot price, in `[0, 2)`. */
  readonly spread: number
  /**
   * False makes it a good that the hub sells and never buys (ADR-0009, section 1). Absent means
   * true.
   */
  readonly hubBuys?: boolean
}

export function hubBuysCommodity(parameters: HubCommodityParameters): boolean {
  return parameters.hubBuys !== false
}

/**
 * `maxStock` may lie below `targetStock`: the pricing is defined for it, and the config schema
 * forbids it.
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

/** A stock above `maxStock` is valid: a retune can lower `maxStock` and never cuts the stock. */
export function assertHubStock(stock: number): void {
  if (!Number.isSafeInteger(stock) || stock < 0) {
    throw invalidParameter('stock must be a whole number of at least zero', stock)
  }
}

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
