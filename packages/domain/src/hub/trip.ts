import { DomainError } from '../errors.js'
import type { Point } from '../geometry/point.js'
import { assertTradeQuantity, hubBuysCommodity, type HubCommodityParameters } from './parameters.js'
import { quotePurchase, quoteSale, type LineQuoteResult } from './pricing.js'
import { isDeliveryLine, type TradeLine, type TradeSide, type TripLine } from '../trip/lines.js'

export type { TradeLine } from '../trip/lines.js'

interface HubCommodityState {
  readonly parameters: HubCommodityParameters
  /** It may lie above `maxStock`. */
  readonly stock: number
}

/** A resource the map lacks is not traded there. */
export type HubState = ReadonlyMap<string, HubCommodityState>

export interface QuotedTradeLine {
  readonly resourceId: string
  readonly side: TradeSide
  readonly quantity: number
  /** Before commission. */
  readonly totalCredits: number
  /** `ceil(totalCredits * commissionRate)` for a sale, zero for a purchase. */
  readonly commissionCredits: number
  readonly stockBefore: number
  readonly stockAfter: number
  readonly spotPriceAfter: number
}

export interface TripQuote {
  readonly lines: readonly QuotedTradeLine[]
  readonly grossProceedsCredits: number
  readonly commissionCredits: number
  readonly netProceedsCredits: number
  readonly purchaseCostCredits: number
  readonly stocksAfter: ReadonlyMap<string, number>
}

interface QuantityLimitBreach {
  readonly resourceId: string
  readonly side: TradeSide
  readonly quantity: number
  readonly maxQuantity: number
}

/**
 * The trip is all or nothing. The checks run in this order, and the refusal lists every line that
 * fails the first failing check.
 */
export type TripRefusal =
  | { readonly code: 'trip_mixed_destination' }
  | { readonly code: 'commodity_not_traded'; readonly resourceIds: readonly string[] }
  | { readonly code: 'hub_stock_limit'; readonly lines: readonly QuantityLimitBreach[] }
  | { readonly code: 'zero_proceeds'; readonly resourceIds: readonly string[] }
  | {
      readonly code: 'price_moved'
      readonly resourceIds: readonly string[]
      readonly quote: TripQuote
    }

export type TripQuoteResult =
  | { readonly ok: true; readonly quote: TripQuote }
  | { readonly ok: false; readonly refusal: TripRefusal }

/**
 * Prices every line on the hub's stock before the trip: a commodity appears at most once in a trip.
 */
export function quoteTrip(
  hub: HubState,
  tripLines: readonly TripLine[],
  commissionRate: number,
): TripQuoteResult {
  if (tripLines.some(isDeliveryLine)) {
    return { ok: false, refusal: { code: 'trip_mixed_destination' } }
  }
  const lines = tripLines.filter((line): line is TradeLine => !isDeliveryLine(line))
  assertTripInput(lines, commissionRate)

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
 * `ceil(proceeds * rate)`. A product within its rounding error of a whole number counts as that
 * number, so 100 credits at `0.07` pay 7, not 8.
 */
export function saleCommission(proceedsCredits: number, commissionRate: number): number {
  const exact = proceedsCredits * commissionRate
  const nearest = Math.round(exact)
  if (Math.abs(exact - nearest) <= 2 * Number.EPSILON * exact) {
    return nearest
  }
  return Math.ceil(exact)
}

function isZeroProceedsSale(quoted: QuotedTradeLine): boolean {
  return quoted.side === 'sale' && quoted.totalCredits - quoted.commissionCredits === 0
}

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
 * In this order. The credits in transit are released at `arriveAt`, and the goods bought reach the
 * inventory at `returnAt`.
 */
export const TRADE_TRIP_PHASES = ['outbound', 'returning', 'completed'] as const

export type TradeTripPhase = (typeof TRADE_TRIP_PHASES)[number]

/** The price is fixed at the commit. */
export interface HubTradeTripLine {
  readonly resourceId: string
  readonly side: TradeSide
  readonly quantity: number
  /** Before commission. */
  readonly totalCredits: number
  readonly commissionCredits: number
}

/**
 * Stored like a trade line, so the release at `arriveAt` is computed from the lines alone, like
 * that of a sale.
 */
export interface DeliveryTripLine {
  readonly side: 'deliver'
  readonly contractId: string
  readonly resourceId: string
  readonly quantity: number
  /** `quantity * reward_per_unit` of the contract. */
  readonly totalCredits: number
  /** No commission is taken on a delivery. */
  readonly commissionCredits: number
}

/** Goods for another player. No credits move. */
export interface HelpTripLine {
  readonly side: 'help'
  readonly resourceId: string
  readonly quantity: number
  /** Zero, like the commission. */
  readonly totalCredits: number
  readonly commissionCredits: number
}

/** A trip has the lines of its destination only. */
export type TradeTripLine = HubTradeTripLine | DeliveryTripLine | HelpTripLine

interface TradeTripBase {
  readonly id: string
  readonly launchedAt: number
  /** The credits in transit are released then. */
  readonly arriveAt: number
  readonly returnAt: number
  readonly phase: TradeTripPhase
}

/** Everything but the phase is fixed at the commit (ADR-0009, section 5). */
export interface HubTradeTrip extends TradeTripBase {
  readonly destination: 'hub'
  readonly hubId: string
  readonly lines: readonly HubTradeTripLine[]
}

/**
 * The outbound leg meets a moving cycler, so the two legs differ in length (ADR-0011, section 7).
 */
export interface DeliveryTrip extends TradeTripBase {
  readonly destination: 'cycler'
  readonly contractWeekId: string
  readonly meetingPoint: Point
  readonly lines: readonly DeliveryTripLine[]
}

/** Brings a help crate to the station of another player (ADR-0023). */
export interface HelpTrip extends TradeTripBase {
  readonly destination: 'station'
  readonly helpRequestId: string
  /** Where the station was at the commit. */
  readonly meetingPoint: Point
  readonly lines: readonly HelpTripLine[]
}

/**
 * The settle applies every kind from the stored rows alone and never reads or locks the hub, the
 * contract or the other station.
 */
export type TradeTrip = HubTradeTrip | DeliveryTrip | HelpTrip

export function isDeliveryTripLine(line: TradeTripLine): line is DeliveryTripLine {
  return line.side === 'deliver'
}

export function isDeliveryTrip(trip: TradeTrip): trip is DeliveryTrip {
  return trip.destination === 'cycler'
}

export function isHelpTrip(trip: TradeTrip): trip is HelpTrip {
  return trip.destination === 'station'
}

/**
 * The credit movements of a trip's commit (ADR-0009, sections 5 and 6, and ADR-0011, section 7).
 */
interface TradeTripCommitCredits {
  readonly grossProceedsCredits: number
  readonly commissionCredits: number
  readonly rewardCredits: number
  readonly purchaseCostCredits: number
  /**
   * The part of the purchase cost paid from transit: `min(net proceeds + rewards, purchase cost)`.
   */
  readonly purchaseFromTransitCredits: number
  readonly purchaseFromWalletCredits: number
  /** What the commit leaves in transit. It moves to the wallet at `arriveAt`. */
  readonly transitCredits: number
}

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
      case 'help':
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

/** The credits that move from transit to the wallet at `arriveAt`. */
export function tradeTripTransitCredits(lines: readonly TradeTripLine[]): number {
  return tradeTripCommitCredits(lines).transitCredits
}

export function tradeTripCargoHome(lines: readonly TradeTripLine[]): ReadonlyMap<string, number> {
  return new Map(
    lines
      .filter((line) => line.side === 'purchase')
      .map((line) => [line.resourceId, line.quantity]),
  )
}

/** `arriveAt` while the trip is `outbound`, `returnAt` while it is `returning`. */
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
