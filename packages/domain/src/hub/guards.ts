import { DomainError } from '../errors.js'
import type { HubCommodityParameters } from './parameters.js'

/*
 * The market guards of ADR-0013 (roadmap `P7-07`): caps on what one line and one player may take
 * from one hub commodity, each a share of the commodity's `targetStock`. The price curve already
 * makes every trade pay for the stock change it causes (ADR-0009, section 2). These caps add what
 * the curve does not give: a bound on how far one line moves a price, and a bound on how fast one
 * player can empty a hub of a commodity (cornering). Nothing here reads a clock: the caller gives
 * the instant and the purchases it counted.
 */

/** The caps of `market_guards` in `gameconfig/hubs.json`, in the domain's units. */
export interface MarketGuardRules {
  /**
   * `max_trade_ratio`: the largest line, sale or purchase, as a share of `targetStock`. Finite, in
   * `(0, 1]`.
   */
  readonly maxTradeRatio: number
  /**
   * `max_player_buy_ratio`: the most one player may buy of one hub commodity within one buy window,
   * as a share of `targetStock`. Finite, in `(0, 1]`.
   */
  readonly maxPlayerBuyRatio: number
  /** `buy_window_hours` in milliseconds: the length of the trailing buy window. Whole, at least 1. */
  readonly buyWindowMs: number
}

/**
 * What `quoteTrip` needs to apply the guards to the lines of one trip at one hub: the caps, and the
 * units of each commodity that the player already bought at this hub within the buy window.
 */
export interface TripGuards {
  readonly rules: MarketGuardRules
  /**
   * Units of each commodity bought at this hub by the player's trips launched within the buy window
   * that ends at the instant of the quote or commit (`buyWindowStart`), by resource id. The trip
   * being priced is not in it. A commodity that is absent counts zero.
   */
  readonly boughtInWindow: ReadonlyMap<string, number>
}

/** Milliseconds in one hour, to turn `buy_window_hours` into `buyWindowMs`. */
export const MS_PER_HOUR = 3_600_000

/**
 * Builds the guard rules from the `market_guards` block of `hubs.json`.
 *
 * @param config The block, as the config schema parsed it.
 * @returns The rules, the window in milliseconds.
 * @throws DomainError `invalid_trade_input` for a value out of range.
 */
export function marketGuardRulesFromConfig(config: {
  readonly max_trade_ratio: number
  readonly max_player_buy_ratio: number
  readonly buy_window_hours: number
}): MarketGuardRules {
  const rules: MarketGuardRules = {
    maxTradeRatio: config.max_trade_ratio,
    maxPlayerBuyRatio: config.max_player_buy_ratio,
    buyWindowMs: config.buy_window_hours * MS_PER_HOUR,
  }
  assertMarketGuardRules(rules)
  return rules
}

/**
 * Checks the guard rules: both ratios finite and in `(0, 1]`, the window a whole number of
 * milliseconds of at least 1.
 *
 * @param rules The rules to check.
 * @throws DomainError `invalid_trade_input` for a value out of range.
 */
export function assertMarketGuardRules(rules: MarketGuardRules): void {
  for (const [name, ratio] of [
    ['maxTradeRatio', rules.maxTradeRatio],
    ['maxPlayerBuyRatio', rules.maxPlayerBuyRatio],
  ] as const) {
    if (!Number.isFinite(ratio) || ratio <= 0 || ratio > 1) {
      throw new DomainError(
        'invalid_trade_input',
        `${name} must be a finite number in (0, 1], got ${String(ratio)}`,
      )
    }
  }
  if (!Number.isSafeInteger(rules.buyWindowMs) || rules.buyWindowMs < 1) {
    throw new DomainError(
      'invalid_trade_input',
      `buyWindowMs must be a whole number of at least 1, got ${String(rules.buyWindowMs)}`,
    )
  }
}

/**
 * A share of a stock in whole units, rounded down. The product is evaluated in floating point, and
 * a product within its rounding error of a whole number counts as that whole number, so a ratio is
 * applied as the decimal it was written as (`0.29 * 100` gives 29, not 28).
 *
 * @param ratio A share, finite and at least zero.
 * @param stock A stock, whole units of at least zero.
 * @returns Whole units, at least zero.
 */
export function shareOfStockUnits(ratio: number, stock: number): number {
  const exact = ratio * stock
  const nearest = Math.round(exact)
  if (Math.abs(exact - nearest) <= 2 * Number.EPSILON * exact) {
    return nearest
  }
  return Math.floor(exact)
}

/**
 * The largest quantity one trade line, sale or purchase, may move of a commodity:
 * `floor(maxTradeRatio * targetStock)`. A line of at most this size moves the spot price by at
 * most the factor `exp(elasticity * maxTradeRatio)`, since `spot(S - q) / spot(S) =
 * exp(elasticity * q / targetStock)`.
 *
 * @param parameters Parameters of the commodity at this hub.
 * @param rules The guard rules.
 * @returns Whole units, at least zero.
 */
export function maxLineUnits(parameters: HubCommodityParameters, rules: MarketGuardRules): number {
  return shareOfStockUnits(rules.maxTradeRatio, parameters.targetStock)
}

/**
 * The most one player may buy of a commodity at one hub within one buy window:
 * `floor(maxPlayerBuyRatio * targetStock)`.
 *
 * @param parameters Parameters of the commodity at this hub.
 * @param rules The guard rules.
 * @returns Whole units, at least zero.
 */
export function playerBuyCapUnits(
  parameters: HubCommodityParameters,
  rules: MarketGuardRules,
): number {
  return shareOfStockUnits(rules.maxPlayerBuyRatio, parameters.targetStock)
}

/**
 * The start of the buy window that ends at an instant. A purchase counts against the cap while its
 * trip's commit lies after this start: `launchedAt > at - buyWindowMs`. So a purchase stops
 * counting exactly `buyWindowMs` after its commit, and the window slides with the clock rather than
 * resetting at fixed times, which would let a player buy twice the cap around a reset.
 *
 * @param at The instant of the quote or commit, in milliseconds since the epoch.
 * @param rules The guard rules.
 * @returns The start of the window, exclusive.
 */
export function buyWindowStart(at: number, rules: MarketGuardRules): number {
  return at - rules.buyWindowMs
}

/**
 * The units of a commodity that a player may still buy at one hub in the current buy window:
 * the cap less what the player bought in the window, at least zero.
 *
 * @param parameters Parameters of the commodity at this hub.
 * @param rules The guard rules.
 * @param boughtUnits Units the player bought of it at this hub within the window.
 * @returns Whole units, at least zero.
 */
export function playerBuyRoomUnits(
  parameters: HubCommodityParameters,
  rules: MarketGuardRules,
  boughtUnits: number,
): number {
  return Math.max(0, playerBuyCapUnits(parameters, rules) - boughtUnits)
}
