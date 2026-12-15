import { DomainError } from '../errors.js'
import type { Point } from '../geometry/point.js'
import { isDeliveryLine, type DeliveryLine, type TripLine } from '../trip/lines.js'
import { meetCycler, type CyclerMeeting, type CyclerPath } from './cycler.js'
import { assertWholeInRange } from './input.js'
import { assertContractWeek, type ContractWeek } from './week.js'

/** A contract week as a delivery reads it: its interval, its stored path and whether it is over. */
export interface DeliveryWeek extends ContractWeek {
  /** The path stored on the week's row. */
  readonly path: CyclerPath
  /**
   * Whether the next contract week has been created. Its contracts were sized from this week's
   * final progress, so this week takes no more deliveries (ADR-0011, section 8).
   */
  readonly hasSuccessor: boolean
}

/** One contract of the week, as read under the cycler lock. */
export interface ContractState {
  readonly id: string
  /** The resource the contract asks for. */
  readonly resourceId: string
  /** `reward_per_unit`, whole credits of at least 1. */
  readonly rewardPerUnit: number
  /** `demand_units`, a whole number of at least 1. */
  readonly demandUnits: number
  /** `committed_units`, a whole number in `[0, demandUnits]`. */
  readonly committedUnits: number
}

/** The freighter that flies a delivery trip. */
export interface DeliveryFreighter {
  /** Map units per minute, faster than any cycler (`P6-14` checks it in the config). */
  readonly speedUnitsPerMin: number
}

/** One delivery line, priced and counted. */
export interface QuotedDeliveryLine {
  readonly contractId: string
  readonly resourceId: string
  readonly quantity: number
  /** `quantity * rewardPerUnit`, exact. No commission is taken on a delivery. */
  readonly rewardCredits: number
  readonly committedBefore: number
  /** `committedBefore + quantity`, at most the demand. */
  readonly committedAfter: number
  /** Whether this line brings the contract to its demand: the commit then writes `filled_at`. */
  readonly fills: boolean
}

/** A delivery trip as it would be committed. */
export interface DeliveryTripQuote {
  /** The lines, in the order given. */
  readonly lines: readonly QuotedDeliveryLine[]
  /** Sum of the line rewards. */
  readonly totalRewardCredits: number
  /** The trip times and the meeting point. */
  readonly meeting: CyclerMeeting
}

/** A delivery line over the demand left, with the largest quantity that fits. */
export interface DemandLimitBreach {
  readonly contractId: string
  readonly quantity: number
  readonly maxQuantity: number
}

/**
 * Why a delivery trip is refused. The trip is all or nothing and a line is never cut. The checks
 * run in this order:
 *
 * - `trip_mixed_destination`: the request carries trade lines, which go to a hub.
 * - `contract_closed`: the commit lies outside `[opensAt, closesAt)`, or the next week exists.
 * - `cycler_out_of_reach`: the freighter would meet the cycler at or after `closesAt`. It carries
 *   the station's last instant and `closesAt`.
 * - `contract_not_found`: these contracts are not contracts of the week.
 * - `contract_demand_limit`: these lines exceed the demand left, each with the largest quantity
 *   that fits.
 */
export type DeliveryTripRefusal =
  | { readonly code: 'trip_mixed_destination' }
  | { readonly code: 'contract_closed'; readonly opensAt: number; readonly closesAt: number }
  | {
      readonly code: 'cycler_out_of_reach'
      readonly lastDeliveryAt: number | null
      readonly closesAt: number
    }
  | { readonly code: 'contract_not_found'; readonly contractIds: readonly string[] }
  | { readonly code: 'contract_demand_limit'; readonly lines: readonly DemandLimitBreach[] }

/** A priced delivery trip, or the reason it is refused. */
export type DeliveryTripQuoteResult =
  | { readonly ok: true; readonly quote: DeliveryTripQuote }
  | { readonly ok: false; readonly refusal: DeliveryTripRefusal }

/**
 * Prices and checks a delivery trip to the week's cycler (ADR-0011, sections 7 and 8): the reward
 * of every line, the new progress of every contract and the trip times, or a typed refusal. The
 * reward is `quantity * rewardPerUnit`, with no rounding and no commission. The station checks
 * that need the station (Trade Dock level, see `deliveryAllowed`; a free freighter; the cargo; the
 * inventory) are the caller's. Nothing is changed: the caller writes the progress, `filled_at` at
 * the commit time for a line that `fills`, the contributions and the trip.
 *
 * @param week The week, its path and whether its successor exists.
 * @param contracts The contracts of the week, by id.
 * @param lines The lines of the request, at least one, each contract at most once and each
 *   resource at most once.
 * @param station The station's position.
 * @param freighter The freighter's speed.
 * @param at The commit time, whole milliseconds.
 * @returns The quote or the refusal.
 * @throws DomainError `invalid_contract_input` for no line, a quantity that is not a whole number
 *   of at least 1, a contract or a resource twice, contract state out of range, or a freighter that
 *   is not faster than the cycler.
 */
export function quoteDeliveryTrip(
  week: DeliveryWeek,
  contracts: ReadonlyMap<string, ContractState>,
  lines: readonly TripLine[],
  station: Point,
  freighter: DeliveryFreighter,
  at: number,
): DeliveryTripQuoteResult {
  assertContractWeek(week)
  assertWholeInRange(at, 'at', Number.MIN_SAFE_INTEGER)
  if (lines.length === 0) {
    throw new DomainError('invalid_contract_input', 'a delivery trip needs at least one line')
  }
  if (!lines.every(isDeliveryLine)) {
    return { ok: false, refusal: { code: 'trip_mixed_destination' } }
  }
  assertDeliveryLines(lines)
  if (at < week.opensAt || at >= week.closesAt || week.hasSuccessor) {
    return {
      ok: false,
      refusal: { code: 'contract_closed', opensAt: week.opensAt, closesAt: week.closesAt },
    }
  }

  const meeting = meetCycler(week.path, week, station, freighter.speedUnitsPerMin, at)
  if (!meeting.ok) {
    return { ok: false, refusal: meeting.refusal }
  }

  const missing = lines.filter((line) => !contracts.has(line.contractId))
  if (missing.length > 0) {
    return {
      ok: false,
      refusal: { code: 'contract_not_found', contractIds: missing.map((line) => line.contractId) },
    }
  }
  const named = lines.map((line) => ({ line, contract: contracts.get(line.contractId)! }))
  assertContracts(named.map(({ contract }) => contract))

  const breaches = named
    .filter(({ line, contract }) => contract.committedUnits + line.quantity > contract.demandUnits)
    .map(({ line, contract }) => ({
      contractId: line.contractId,
      quantity: line.quantity,
      maxQuantity: contract.demandUnits - contract.committedUnits,
    }))
  if (breaches.length > 0) {
    return { ok: false, refusal: { code: 'contract_demand_limit', lines: breaches } }
  }

  const quoted = named.map(({ line, contract }) => quoteLine(line, contract))
  return {
    ok: true,
    quote: {
      lines: quoted,
      totalRewardCredits: quoted.reduce((sum, line) => sum + line.rewardCredits, 0),
      meeting: meeting.meeting,
    },
  }
}

/**
 * The Trade Dock gate of contracts (ADR-0011, section 12): a station may deliver once its Trade
 * Dock is at least at `min_trade_dock_level`. Below it the commit refuses with `contract_locked`,
 * and the web client shows no contracts.
 *
 * @param tradeDockLevel The station's Trade Dock level, zero when it has none.
 * @param minTradeDockLevel `min_trade_dock_level`, a whole number of at least 1.
 * @returns `true` when the station may deliver.
 * @throws DomainError `invalid_contract_input` for values that are not whole numbers in range.
 */
export function deliveryAllowed(tradeDockLevel: number, minTradeDockLevel: number): boolean {
  assertWholeInRange(tradeDockLevel, 'tradeDockLevel', 0)
  assertWholeInRange(minTradeDockLevel, 'minTradeDockLevel', 1)
  return tradeDockLevel >= minTradeDockLevel
}

function quoteLine(line: DeliveryLine, contract: ContractState): QuotedDeliveryLine {
  const committedAfter = contract.committedUnits + line.quantity
  const rewardCredits = line.quantity * contract.rewardPerUnit
  assertWholeInRange(rewardCredits, 'rewardCredits', 1)
  return {
    contractId: line.contractId,
    resourceId: contract.resourceId,
    quantity: line.quantity,
    rewardCredits,
    committedBefore: contract.committedUnits,
    committedAfter,
    fills: committedAfter === contract.demandUnits,
  }
}

function assertDeliveryLines(lines: readonly DeliveryLine[]): void {
  const seen = new Set<string>()
  for (const line of lines) {
    if (seen.has(line.contractId)) {
      throw new DomainError(
        'invalid_contract_input',
        `contract ${line.contractId} appears more than once in the trip`,
      )
    }
    seen.add(line.contractId)
    assertWholeInRange(line.quantity, 'quantity', 1)
  }
}

function assertContracts(contracts: readonly ContractState[]): void {
  const resources = new Set<string>()
  for (const contract of contracts) {
    if (resources.has(contract.resourceId)) {
      throw new DomainError(
        'invalid_contract_input',
        `${contract.resourceId} appears more than once in the trip`,
      )
    }
    resources.add(contract.resourceId)
    assertWholeInRange(contract.rewardPerUnit, 'rewardPerUnit', 1)
    assertWholeInRange(contract.demandUnits, 'demandUnits', 1)
    assertWholeInRange(contract.committedUnits, 'committedUnits', 0, contract.demandUnits)
  }
}
