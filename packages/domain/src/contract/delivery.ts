import { DomainError } from '../errors.js'
import type { Point } from '../geometry/point.js'
import { isDeliveryLine, type DeliveryLine, type TripLine } from '../trip/lines.js'
import { meetCycler, type CyclerMeeting, type CyclerPath } from './cycler.js'
import { assertWholeInRange } from './input.js'
import { assertContractWeek, type ContractWeek } from './week.js'

export interface DeliveryWeek extends ContractWeek {
  readonly path: CyclerPath
  /**
   * Once the next week is created, its contracts are sized from this week's progress, so this week
   * takes no more deliveries (ADR-0011, section 8).
   */
  readonly hasSuccessor: boolean
}

export interface ContractState {
  readonly id: string
  readonly resourceId: string
  /** `reward_per_unit`, whole credits of at least 1. */
  readonly rewardPerUnit: number
  /** `demand_units`, a whole number of at least 1. */
  readonly demandUnits: number
  /** `committed_units`, a whole number in `[0, demandUnits]`. */
  readonly committedUnits: number
}

interface DeliveryFreighter {
  /** Faster than any cycler, which the config checks guarantee. */
  readonly speedUnitsPerMin: number
}

interface QuotedDeliveryLine {
  readonly contractId: string
  readonly resourceId: string
  readonly quantity: number
  /** No commission is taken on a delivery. */
  readonly rewardCredits: number
  readonly committedBefore: number
  /** `committedBefore + quantity`, at most the demand. */
  readonly committedAfter: number
  /** The line brings the contract to its demand. */
  readonly fills: boolean
}

export interface DeliveryTripQuote {
  readonly lines: readonly QuotedDeliveryLine[]
  readonly totalRewardCredits: number
  readonly meeting: CyclerMeeting
}

interface DemandLimitBreach {
  readonly contractId: string
  readonly quantity: number
  readonly maxQuantity: number
}

/** The trip is all or nothing. The checks run in this order. */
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

export type DeliveryTripQuoteResult =
  | { readonly ok: true; readonly quote: DeliveryTripQuote }
  | { readonly ok: false; readonly refusal: DeliveryTripRefusal }

/**
 * Prices and checks a delivery trip to the week's cycler (ADR-0011, sections 7 and 8). The checks
 * of the station (dock level, freighter, cargo, inventory) are the caller's.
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
 * A station may deliver once its Trade Dock is at `min_trade_dock_level` (ADR-0011, section 12).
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
