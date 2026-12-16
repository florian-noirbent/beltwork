import { DomainError } from '../errors.js'
import type { Point } from '../geometry/point.js'
import {
  assertMarketGuardRules,
  maxLineUnits,
  playerBuyRoomUnits,
  type TripGuards,
} from './guards.js'
import { assertTradeQuantity, hubBuysCommodity, type HubCommodityParameters } from './parameters.js'
import { quotePurchase, quoteSale, type LineQuoteResult } from './pricing.js'
import { isDeliveryLine, type TradeLine, type TradeSide, type TripLine } from '../trip/lines.js'

export type { TradeLine, TradeSide } from '../trip/lines.js'

/** One commodity a hub trades: its parameters and its current stock. */
export interface HubCommodityState {
  readonly parameters: HubCommodityParameters
  /** Current stock, a whole number of at least zero. It may lie above `parameters.maxStock`. */
  readonly stock: number
}

/** The commodities of one hub, by resource id. A resource the map lacks is not traded there. */
export type HubState = ReadonlyMap<string, HubCommodityState>

/** One priced line of a trip. */
export interface QuotedTradeLine {
  readonly resourceId: string
  readonly side: TradeSide
  readonly quantity: number
  /** Proceeds of a sale (rounded down) or cost of a purchase (rounded up), before commission. */
  readonly totalCredits: number
  /** `ceil(totalCredits * commissionRate)` for a sale, zero for a purchase. */
  readonly commissionCredits: number
  readonly stockBefore: number
  readonly stockAfter: number
  /** Spot price at `stockAfter`, in credits per unit. */
  readonly spotPriceAfter: number
}

/** A whole trip priced against one hub: every line, the totals and the new stocks. */
export interface TripQuote {
  /** The lines, in the order given. */
  readonly lines: readonly QuotedTradeLine[]
  /** Sum of the sale totals, before commission. */
  readonly grossProceedsCredits: number
  /** Sum of the commissions of the sale lines. */
  readonly commissionCredits: number
  /** `grossProceedsCredits - commissionCredits`, at least zero. */
  readonly netProceedsCredits: number
  /** Sum of the purchase totals. */
  readonly purchaseCostCredits: number
  /** The stock of every traded commodity after the trip, by resource id. */
  readonly stocksAfter: ReadonlyMap<string, number>
}

/**
 * A line that a quantity cap refuses (the stock limits, the line cap or the player's buy cap), with
 * the largest quantity of its side that this cap allows.
 */
export interface QuantityLimitBreach {
  readonly resourceId: string
  readonly side: TradeSide
  readonly quantity: number
  readonly maxQuantity: number
}

/**
 * Why a trip is refused. A trip is all or nothing, so one refused line refuses it. The checks run
 * in this order, and the refusal lists every line that fails the first failing check:
 *
 * - `trip_mixed_destination`: the request carries delivery lines, which go to the week's cycler and
 *   never to a hub (ADR-0011, section 7).
 * - `commodity_not_traded`: the hub does not list these resources, or these are sale lines of
 *   commodities the hub sells and does not buy (`hubBuys` false).
 * - `trade_size_limit` (only with guards): these lines move more than `maxLineUnits` (ADR-0013).
 * - `player_buy_limit` (only with guards): these purchase lines would take the player's purchases
 *   of the commodity at this hub within the buy window above its cap (ADR-0013). The largest
 *   quantity is what the player may still buy in the window.
 * - `hub_stock_limit`: these lines would take a stock above `maxStock` or below zero.
 * - `zero_proceeds`: these sale lines would pay nothing once the commission is taken (ADR-0013):
 *   the goods would leave the station for no credit.
 * - `price_moved`: the price of these lines is worse than their `limitTotalCredits`. The refusal
 *   carries the fresh quote, so the player can confirm again.
 *
 * Each cap reports its own largest quantity: a line refused by one cap may still exceed another.
 */
export type TripRefusal =
  | { readonly code: 'trip_mixed_destination' }
  | { readonly code: 'commodity_not_traded'; readonly resourceIds: readonly string[] }
  | { readonly code: 'trade_size_limit'; readonly lines: readonly QuantityLimitBreach[] }
  | { readonly code: 'player_buy_limit'; readonly lines: readonly QuantityLimitBreach[] }
  | { readonly code: 'hub_stock_limit'; readonly lines: readonly QuantityLimitBreach[] }
  | { readonly code: 'zero_proceeds'; readonly resourceIds: readonly string[] }
  | {
      readonly code: 'price_moved'
      readonly resourceIds: readonly string[]
      readonly quote: TripQuote
    }

/** A priced trip, or the reason it is refused. */
export type TripQuoteResult =
  | { readonly ok: true; readonly quote: TripQuote }
  | { readonly ok: false; readonly refusal: TripRefusal }

/**
 * Prices every line of a trip against one hub, as at commit (point 3 of the hub market design).
 * Each line is priced on the hub's stock before the trip: a commodity appears at most once in a
 * trip, so no line moves the stock another line reads. The same hub state and the same lines
 * always give the same quote.
 *
 * @param hub The hub's commodities and stocks, read under the hub lock for a commit and without
 *   one for an estimate.
 * @param lines The lines of the trip, at least one, each commodity at most once. A delivery line
 *   refuses the whole trip with `trip_mixed_destination`, before anything else is checked.
 * @param commissionRate Commission on sales as a fraction, in `[0, 1)`, from the Trade Dock level.
 * @param guards The market guards of the player at this hub (ADR-0013), which the quote route and
 *   the commit always pass. `null` prices the lines without the line cap and the player's buy cap:
 *   the web client's estimate does so, since it does not know the player's purchases, and the
 *   quote route then applies them. The refusal of a sale that pays nothing applies either way.
 * @returns The quote, or the refusal. Nothing is changed: the caller writes the new stocks.
 * @throws DomainError `invalid_trade_input` for no line, a commodity given twice, a quantity or a
 *   limit out of range, a commission rate out of range or guard rules out of range, and
 *   `invalid_hub_parameters` for hub parameters or stocks out of range.
 */
export function quoteTrip(
  hub: HubState,
  tripLines: readonly TripLine[],
  commissionRate: number,
  guards: TripGuards | null,
): TripQuoteResult {
  if (tripLines.some(isDeliveryLine)) {
    return { ok: false, refusal: { code: 'trip_mixed_destination' } }
  }
  const lines = tripLines.filter((line): line is TradeLine => !isDeliveryLine(line))
  assertTripInput(lines, commissionRate)
  if (guards !== null) {
    assertMarketGuardRules(guards.rules)
  }

  const notTraded = lines.filter((line) => !isTraded(hub, line))
  if (notTraded.length > 0) {
    return {
      ok: false,
      refusal: {
        code: 'commodity_not_traded',
        resourceIds: notTraded.map((line) => line.resourceId),
      },
    }
  }

  if (guards !== null) {
    const guardRefusal = tripGuardRefusal(hub, lines, guards)
    if (guardRefusal !== null) {
      return { ok: false, refusal: guardRefusal }
    }
  }

  const breaches: QuantityLimitBreach[] = []
  const priced: { readonly line: TradeLine; readonly quoted: QuotedTradeLine }[] = []
  for (const line of lines) {
    const commodity = requireCommodity(hub, line.resourceId)
    const result = quoteLine(commodity, line)
    if (result.ok) {
      priced.push({ line, quoted: toQuotedLine(commodity, line, result, commissionRate) })
    } else {
      breaches.push({
        resourceId: line.resourceId,
        side: line.side,
        quantity: line.quantity,
        maxQuantity: result.refusal.maxQuantity,
      })
    }
  }
  if (breaches.length > 0) {
    return { ok: false, refusal: { code: 'hub_stock_limit', lines: breaches } }
  }

  const paysNothing = priced.filter(({ quoted }) => isZeroProceedsSale(quoted))
  if (paysNothing.length > 0) {
    return {
      ok: false,
      refusal: {
        code: 'zero_proceeds',
        resourceIds: paysNothing.map(({ line }) => line.resourceId),
      },
    }
  }

  const quote = summarise(priced.map(({ quoted }) => quoted))
  const moved = priced.filter(({ line, quoted }) => isWorseThanLimit(line, quoted))
  if (moved.length > 0) {
    return {
      ok: false,
      refusal: {
        code: 'price_moved',
        resourceIds: moved.map(({ line }) => line.resourceId),
        quote,
      },
    }
  }
  return { ok: true, quote }
}

/**
 * Commission on the proceeds of one sale line: `ceil(proceeds * rate)`, in the hub's favour. The
 * product is evaluated in floating point, and a product within its rounding error of a whole
 * number counts as that whole number, so a rate is applied as the decimal it was written as
 * (100 credits at `0.07` pay 7, not 8).
 *
 * @param proceedsCredits Proceeds of the line, whole credits of at least zero.
 * @param commissionRate Fraction in `[0, 1)`.
 * @returns Whole credits, at most `proceedsCredits`.
 */
export function saleCommission(proceedsCredits: number, commissionRate: number): number {
  const exact = proceedsCredits * commissionRate
  const nearest = Math.round(exact)
  if (Math.abs(exact - nearest) <= 2 * Number.EPSILON * exact) {
    return nearest
  }
  return Math.ceil(exact)
}

/**
 * The first guard of ADR-0013 that refuses lines of the trip, in the order of `TripRefusal`: the
 * line cap, then the player's buy cap. `null` when every line passes both.
 */
function tripGuardRefusal(
  hub: HubState,
  lines: readonly TradeLine[],
  guards: TripGuards,
): TripRefusal | null {
  const tooLarge = breachesOf(lines, (line) =>
    maxLineUnits(requireCommodity(hub, line.resourceId).parameters, guards.rules),
  )
  if (tooLarge.length > 0) {
    return { code: 'trade_size_limit', lines: tooLarge }
  }
  const overCap = breachesOf(
    lines.filter((line) => line.side === 'purchase'),
    (line) =>
      playerBuyRoomUnits(
        requireCommodity(hub, line.resourceId).parameters,
        guards.rules,
        guards.boughtInWindow.get(line.resourceId) ?? 0,
      ),
  )
  if (overCap.length > 0) {
    return { code: 'player_buy_limit', lines: overCap }
  }
  return null
}

/** The lines whose quantity is above the largest quantity a cap allows for them. */
function breachesOf(
  lines: readonly TradeLine[],
  maxQuantityOf: (line: TradeLine) => number,
): QuantityLimitBreach[] {
  return lines.flatMap((line) => {
    const maxQuantity = maxQuantityOf(line)
    return line.quantity > maxQuantity
      ? [{ resourceId: line.resourceId, side: line.side, quantity: line.quantity, maxQuantity }]
      : []
  })
}

/** Whether a priced line is a sale whose proceeds the commission takes whole. */
function isZeroProceedsSale(quoted: QuotedTradeLine): boolean {
  return quoted.side === 'sale' && quoted.totalCredits - quoted.commissionCredits === 0
}

/** Whether the hub takes this line at all: it lists the commodity, and buys it for a sale. */
function isTraded(hub: HubState, line: TradeLine): boolean {
  const commodity = hub.get(line.resourceId)
  if (commodity === undefined) {
    return false
  }
  return line.side === 'purchase' || hubBuysCommodity(commodity.parameters)
}

function quoteLine(commodity: HubCommodityState, line: TradeLine): LineQuoteResult {
  return line.side === 'sale'
    ? quoteSale(commodity.parameters, commodity.stock, line.quantity)
    : quotePurchase(commodity.parameters, commodity.stock, line.quantity)
}

function toQuotedLine(
  commodity: HubCommodityState,
  line: TradeLine,
  result: Extract<LineQuoteResult, { ok: true }>,
  commissionRate: number,
): QuotedTradeLine {
  return {
    resourceId: line.resourceId,
    side: line.side,
    quantity: line.quantity,
    totalCredits: result.totalCredits,
    commissionCredits:
      line.side === 'sale' ? saleCommission(result.totalCredits, commissionRate) : 0,
    stockBefore: commodity.stock,
    stockAfter: result.stockAfter,
    spotPriceAfter: result.spotPriceAfter,
  }
}

function summarise(lines: readonly QuotedTradeLine[]): TripQuote {
  let grossProceedsCredits = 0
  let commissionCredits = 0
  let purchaseCostCredits = 0
  const stocksAfter = new Map<string, number>()
  for (const line of lines) {
    if (line.side === 'sale') {
      grossProceedsCredits += line.totalCredits
      commissionCredits += line.commissionCredits
    } else {
      purchaseCostCredits += line.totalCredits
    }
    stocksAfter.set(line.resourceId, line.stockAfter)
  }
  return {
    lines,
    grossProceedsCredits,
    commissionCredits,
    netProceedsCredits: grossProceedsCredits - commissionCredits,
    purchaseCostCredits,
    stocksAfter,
  }
}

function isWorseThanLimit(line: TradeLine, quoted: QuotedTradeLine): boolean {
  if (line.limitTotalCredits === undefined) {
    return false
  }
  return line.side === 'sale'
    ? quoted.totalCredits < line.limitTotalCredits
    : quoted.totalCredits > line.limitTotalCredits
}

function requireCommodity(hub: HubState, resourceId: string): HubCommodityState {
  const commodity = hub.get(resourceId)
  if (commodity === undefined) {
    // quoteTrip refuses untraded commodities before it prices a line.
    throw new DomainError('invalid_trade_input', `the hub does not trade ${resourceId}`)
  }
  return commodity
}

function assertTripInput(lines: readonly TradeLine[], commissionRate: number): void {
  if (lines.length === 0) {
    throw new DomainError('invalid_trade_input', 'a trip needs at least one line')
  }
  if (!Number.isFinite(commissionRate) || commissionRate < 0 || commissionRate >= 1) {
    throw new DomainError(
      'invalid_trade_input',
      `commission rate must be a finite number in [0, 1), got ${String(commissionRate)}`,
    )
  }
  const seen = new Set<string>()
  for (const line of lines) {
    if (seen.has(line.resourceId)) {
      throw new DomainError(
        'invalid_trade_input',
        `${line.resourceId} appears more than once in the trip`,
      )
    }
    seen.add(line.resourceId)
    assertTradeQuantity(line.quantity)
    const limit = line.limitTotalCredits
    if (limit !== undefined && (!Number.isSafeInteger(limit) || limit < 0)) {
      throw new DomainError(
        'invalid_trade_input',
        `limitTotalCredits must be a whole number of at least zero, got ${String(limit)}`,
      )
    }
  }
}

/**
 * Where a committed trip is (ADR-0009, section 5, and ADR-0011, section 7), in this order:
 *
 * - `outbound`: the freighter flies to its destination, a hub or the week's cycler. The credits the
 *   trip leaves in transit (net sale proceeds, or the delivery reward) wait for `arriveAt`.
 * - `returning`: the freighter flies home, the credits released. The goods bought at a hub wait for
 *   `returnAt`; a delivery trip flies home empty.
 * - `completed`: the goods bought are in the inventory and the freighter is free.
 */
export const TRADE_TRIP_PHASES = ['outbound', 'returning', 'completed'] as const

/** A phase from `TRADE_TRIP_PHASES`. */
export type TradeTripPhase = (typeof TRADE_TRIP_PHASES)[number]

/** One line of a committed trip to a hub, with the price that the commit fixed for good (D19). */
export interface HubTradeTripLine {
  readonly resourceId: string
  readonly side: TradeSide
  /** Units, a whole number of at least 1. */
  readonly quantity: number
  /** Final proceeds of a sale or cost of a purchase, before commission, in whole credits. */
  readonly totalCredits: number
  /** Commission of a sale in whole credits, at most `totalCredits`; zero for a purchase. */
  readonly commissionCredits: number
}

/**
 * One line of a committed trip to the cycler: goods delivered to one contract (ADR-0011, section
 * 7). It is stored like a trade line, with the side `deliver`, so the release at `arriveAt` is
 * computed from the lines alone like that of a sale.
 */
export interface DeliveryTripLine {
  readonly side: 'deliver'
  /** The contract the goods were delivered to. */
  readonly contractId: string
  /** The resource the contract asks for. A resource appears at most once in a trip. */
  readonly resourceId: string
  /** Units, a whole number of at least 1. */
  readonly quantity: number
  /** The reward: `quantity * reward_per_unit` of the contract, exact, in whole credits. */
  readonly totalCredits: number
  /** Always zero: no commission is taken on a delivery. `assertStationState` checks it. */
  readonly commissionCredits: number
}

/** Any line of a committed trip. A trip has the lines of its destination only. */
export type TradeTripLine = HubTradeTripLine | DeliveryTripLine

/** What every committed trip has, whatever its destination. */
interface TradeTripBase {
  /** Row id. The trip commit gives it. */
  readonly id: string
  /** Instant of the commit, in whole milliseconds since the Unix epoch. */
  readonly launchedAt: number
  /** Instant the freighter reaches its destination. The credits in transit are released then. */
  readonly arriveAt: number
  /** Instant the freighter is home again and free. */
  readonly returnAt: number
  readonly phase: TradeTripPhase
}

/**
 * A trip of one freighter from its station to one hub and back, committed and priced (ADR-0009,
 * section 5). Everything but the phase is fixed at commit: the times, the lines and their prices.
 * The two legs last as long: `returnAt - arriveAt = arriveAt - launchedAt`.
 */
export interface HubTradeTrip extends TradeTripBase {
  readonly destination: 'hub'
  /** Hub id in `hubs.json`. */
  readonly hubId: string
  /** The lines, at least one, each commodity at most once. */
  readonly lines: readonly HubTradeTripLine[]
}

/**
 * A trip of one freighter from its station to the Aldrin Cycler of a contract week and back
 * (ADR-0011, section 7). `arriveAt`, `returnAt` and the meeting point are the values of
 * `meetCycler` at the commit, stored and never computed again: the outbound leg meets a moving
 * cycler and the return leg starts at the meeting point, so the two legs differ in length.
 */
export interface DeliveryTrip extends TradeTripBase {
  readonly destination: 'cycler'
  /** Id of the contract week whose cycler the freighter meets. */
  readonly contractWeekId: string
  /** Where the freighter meets the cycler, at `arriveAt`. */
  readonly meetingPoint: Point
  /** The lines, at least one, each contract and each resource at most once. */
  readonly lines: readonly DeliveryTripLine[]
}

/**
 * A committed trip of a station's freighter. Both kinds use a freighter of the Trade Dock, and the
 * settle applies both in the same two steps (`tradeTripTerm`) from the stored rows alone: it never
 * reads or locks the hub, the contract or the contract week.
 */
export type TradeTrip = HubTradeTrip | DeliveryTrip

/**
 * Tells a delivery line from a line of a trip to a hub.
 *
 * @param line A line of a committed trip.
 * @returns `true` for a delivery line.
 */
export function isDeliveryTripLine(line: TradeTripLine): line is DeliveryTripLine {
  return line.side === 'deliver'
}

/**
 * Tells a trip to the cycler from a trip to a hub.
 *
 * @param trip A committed trip.
 * @returns `true` for a delivery trip.
 */
export function isDeliveryTrip(trip: TradeTrip): trip is DeliveryTrip {
  return trip.destination === 'cycler'
}

/**
 * How the credits of a trip move at its commit (ADR-0009, sections 5 and 6, and ADR-0011, section
 * 7), all in whole credits. A trip to a hub posts, in this order and only the amounts above zero:
 * `hub_sale` of `grossProceedsCredits` from the hub to transit, `commission` of
 * `commissionCredits` from transit to the hub, `hub_purchase` of `purchaseFromTransitCredits` from
 * transit to the hub and `hub_purchase` of `purchaseFromWalletCredits` from the wallet to the hub.
 * A delivery trip posts one `contract_reward` per line from the issuer's contract account to
 * transit, `rewardCredits` in all.
 */
export interface TradeTripCommitCredits {
  /** Sum of the sale totals, before commission. */
  readonly grossProceedsCredits: number
  /** Sum of the commissions of the sale lines. */
  readonly commissionCredits: number
  /** Sum of the delivery rewards. */
  readonly rewardCredits: number
  /** Sum of the purchase totals. */
  readonly purchaseCostCredits: number
  /**
   * The part of the purchase cost that the credits the trip brings to transit pay:
   * `min(net proceeds + rewards, purchase cost)`. A trip never has both delivery and purchase
   * lines, so in practice only net proceeds pay purchases.
   */
  readonly purchaseFromTransitCredits: number
  /** The rest of the purchase cost, which the wallet pays at commit. */
  readonly purchaseFromWalletCredits: number
  /**
   * What the commit leaves in transit, which the settle moves to the wallet at `arriveAt`: the net
   * proceeds plus the rewards minus `purchaseFromTransitCredits`, at least zero.
   */
  readonly transitCredits: number
}

/**
 * The credit movements of a trip's commit, computed from its lines alone: the net proceeds of the
 * sale lines pay the purchases first, the wallet pays the rest (ADR-0009, section 5), and the
 * reward of a delivery line goes to transit whole (ADR-0011, section 7).
 *
 * @example
 * // ADR-0009, section 10: 46 332 of proceeds, 2 317 of commission, a purchase of 21 106.
 * tradeTripCommitCredits(trip.lines)
 * // { grossProceedsCredits: 46_332, commissionCredits: 2_317, rewardCredits: 0,
 * //   purchaseCostCredits: 21_106, purchaseFromTransitCredits: 21_106,
 * //   purchaseFromWalletCredits: 0, transitCredits: 22_909 }
 *
 * @param lines The lines of a trip, priced.
 * @returns The amounts, whole credits of at least zero.
 */
export function tradeTripCommitCredits(lines: readonly TradeTripLine[]): TradeTripCommitCredits {
  let grossProceedsCredits = 0
  let commissionCredits = 0
  let rewardCredits = 0
  let purchaseCostCredits = 0
  for (const line of lines) {
    switch (line.side) {
      case 'sale':
        grossProceedsCredits += line.totalCredits
        commissionCredits += line.commissionCredits
        break
      case 'purchase':
        purchaseCostCredits += line.totalCredits
        break
      case 'deliver':
        rewardCredits += line.totalCredits
        break
    }
  }
  const creditedToTransit = grossProceedsCredits - commissionCredits + rewardCredits
  const purchaseFromTransitCredits = Math.min(creditedToTransit, purchaseCostCredits)
  return {
    grossProceedsCredits,
    commissionCredits,
    rewardCredits,
    purchaseCostCredits,
    purchaseFromTransitCredits,
    purchaseFromWalletCredits: purchaseCostCredits - purchaseFromTransitCredits,
    transitCredits: creditedToTransit - purchaseFromTransitCredits,
  }
}

/**
 * The credits a trip leaves in the player's transit account at commit, which the settle moves to
 * the wallet at `arriveAt` (ADR-0009, sections 5 and 6, and ADR-0011, section 7): for a trip to a
 * hub, the net proceeds of the sale lines minus the part of the purchase cost that they paid, and
 * zero when the purchases cost as much or more, since the wallet then paid the rest; for a delivery
 * trip, the sum of its rewards. It is `transitCredits` of {@link tradeTripCommitCredits}.
 *
 * @example
 * // ADR-0009, section 10: 46 332 of proceeds, 2 317 of commission, a purchase of 21 106.
 * tradeTripTransitCredits(trip.lines) // 22_909
 *
 * @param lines The lines of a committed trip.
 * @returns Whole credits, at least zero.
 */
export function tradeTripTransitCredits(lines: readonly TradeTripLine[]): number {
  return tradeTripCommitCredits(lines).transitCredits
}

/**
 * The goods a trip brings home at `returnAt`: the quantity of every purchase line.
 *
 * @param lines The lines of a committed trip.
 * @returns Units by resource id, in the order of the lines; empty for a trip that only sells and
 *   for a delivery trip.
 */
export function tradeTripCargoHome(lines: readonly TradeTripLine[]): ReadonlyMap<string, number> {
  return new Map(
    lines
      .filter((line) => line.side === 'purchase')
      .map((line) => [line.resourceId, line.quantity]),
  )
}

/**
 * The instant at which a trip next changes its station by itself: `arriveAt` while it is
 * `outbound`, `returnAt` while it is `returning`.
 *
 * @param trip A trip.
 * @returns An instant in whole milliseconds since the epoch, or `null` for a completed trip.
 */
export function tradeTripNextChangeAt(trip: TradeTrip): number | null {
  switch (trip.phase) {
    case 'outbound':
      return trip.arriveAt
    case 'returning':
      return trip.returnAt
    case 'completed':
      return null
  }
}
