import type { ResourceQuantities } from '../../construction/level-cost.js'
import { deliveryAllowed, type DeliveryTripQuote } from '../../contract/delivery.js'
import { DomainError } from '../../errors.js'
import { stationTradeDockLevel, type TradeDockRules } from '../../hub/trade-dock.js'
import type { DeliveryTrip, DeliveryTripLine } from '../../hub/trip.js'
import type { StationState } from '../state.js'
import { debitCost, resourceShortfall } from './cost.js'
import { noFreeFreighterRefusal, type NoFreeFreighter } from './freighter.js'

/**
 * The delivery commit of a station (ADR-0011, sections 7 and 11): the checks of the settled
 * station before the cycler lock, and the command that adds a priced delivery trip to it. The
 * checks of the week and of the contracts are `quoteDeliveryTrip`'s.
 */

/** The rules a delivery commit reads: the Trade Dock and the gate of contracts. */
export interface DeliveryTripRules {
  readonly tradeDock: TradeDockRules
  /** `min_trade_dock_level` of `contracts.json`: the Trade Dock level from which a station delivers. */
  readonly minTradeDockLevel: number
}

/** What a delivery asks of a station: the units of one resource, for one contract. */
export interface DeliveryCargoLine {
  readonly resourceId: string
  /** Units, a whole number of at least 1. */
  readonly quantity: number
}

/**
 * Why a station cannot send a delivery trip, in the order the checks run (step 2 of ADR-0011,
 * section 11). The codes are the error codes of `POST /v1/trade/trips`.
 *
 * - `contract_locked`: the station's Trade Dock is below `min_trade_dock_level`, or the station has
 *   none (D30, `deliveryAllowed`).
 * - `no_free_freighter`: every freighter of the dock is on a trip, to a hub or to the cycler.
 * - `cargo_capacity_exceeded`: the goods delivered are more units than the freighter carries.
 * - `insufficient_inventory`: the station holds less than it delivers, with the units missing.
 */
export type DeliveryTripStationRefusal =
  | { readonly code: 'contract_locked'; readonly minTradeDockLevel: number }
  | NoFreeFreighter
  | { readonly code: 'cargo_capacity_exceeded'; readonly cargoUnits: number }
  | { readonly code: 'insufficient_inventory'; readonly missing: ResourceQuantities }

/** What the delivery commit needs beside the station: the new trip's id, week and quote. */
export interface DeliveryTripOrder {
  /** Id of the new trip. The caller generates it. */
  readonly id: string
  /** The contract week whose cycler the freighter meets. */
  readonly contractWeekId: string
  /**
   * The lines priced and counted under the cycler lock, and the meeting computed for a departure
   * at the commit instant (`quoteDeliveryTrip`).
   */
  readonly quote: DeliveryTripQuote
}

/** A committed delivery trip, or why the station refuses it. */
export type DeliveryTripCommitResult =
  | {
      readonly ok: true
      /** The station with the trip added, the goods delivered taken and the reward in transit. */
      readonly state: StationState
      /** The new trip, `outbound`. */
      readonly trip: DeliveryTrip
    }
  | { readonly ok: false; readonly refusal: DeliveryTripStationRefusal }

/**
 * The first reason a station cannot send a delivery trip with these lines, from the station alone
 * (step 2 of ADR-0011, section 11): it needs neither the week nor the progress of the contracts,
 * so the API checks it before it takes the cycler lock. The checks run in the order of
 * `DeliveryTripStationRefusal`. A delivery trip flies home empty, so storage is never checked.
 *
 * @param state The station, settled to the commit instant.
 * @param lines The goods of the trip, each resource at most once.
 * @param rules The Trade Dock rules and the gate.
 * @returns The refusal, or `null` when the station can send the trip.
 * @throws DomainError `invalid_contract_input` when `minTradeDockLevel` is not a whole number of at
 *   least 1.
 */
export function deliveryTripStationRefusal(
  state: StationState,
  lines: readonly DeliveryCargoLine[],
  rules: DeliveryTripRules,
): DeliveryTripStationRefusal | null {
  const level = stationTradeDockLevel(state, rules.tradeDock)
  if (!deliveryAllowed(level, rules.minTradeDockLevel)) {
    return { code: 'contract_locked', minTradeDockLevel: rules.minTradeDockLevel }
  }
  const noFreighter = noFreeFreighterRefusal(state, rules.tradeDock, level)
  if (noFreighter !== null) {
    return noFreighter
  }
  const { cargoUnits } = rules.tradeDock.freighter
  if (lines.reduce((sum, line) => sum + line.quantity, 0) > cargoUnits) {
    return { code: 'cargo_capacity_exceeded', cargoUnits }
  }
  const missing = resourceShortfall(state.inventory, quantitiesOf(lines))
  if (Object.keys(missing).length > 0) {
    return { code: 'insufficient_inventory', missing }
  }
  return null
}

/**
 * The delivery commit (`POST /v1/trade/trips` with the destination `cycler`, ADR-0011, section 7):
 * adds a priced delivery trip to a station. It checks the station again
 * (`deliveryTripStationRefusal`). The trip starts `outbound` at `at` and keeps the times and the
 * meeting point of the quote's meeting. At once, the goods delivered leave the inventory for good
 * (they enter no stock) and the reward is added to the transit balance; it moves to the wallet at
 * `arriveAt` (the trip term of the simulation). The freighter flies home empty and is free at
 * `returnAt`.
 *
 * The contracts' progress, the contributions and the ledger transaction are not part of the
 * station: the caller writes the progress and the contributions under the cycler lock, and the
 * station repository posts the `contract_reward` transaction of a delivery trip it inserts.
 *
 * @example
 * // ADR-0011, section 14: 10 station parts and 5 rig kits, a reward of 42 000 credits.
 * commitDeliveryTrip(station, at, { id, contractWeekId, quote }, rules)
 * // { ok: true, trip: { phase: 'outbound', arriveAt: at + 204_075, ... },
 * //   state: { transitCredits: 42_000, ... } }
 *
 * @param state The station, settled to `at`. It is not changed.
 * @param at The settle instant, in whole milliseconds since the Unix epoch.
 * @param order The trip's id, week and quote.
 * @param rules The Trade Dock rules and the gate.
 * @returns The new state and the trip, or the first refusal of the station.
 * @throws DomainError `invalid_contract_input` when the quote's meeting departs at another instant
 *   than `at`: the meeting depends on the departure, so the API must quote at the settle instant.
 */
export function commitDeliveryTrip(
  state: StationState,
  at: number,
  order: DeliveryTripOrder,
  rules: DeliveryTripRules,
): DeliveryTripCommitResult {
  const { lines: quotedLines, meeting, totalRewardCredits } = order.quote
  if (meeting.departAt !== at) {
    throw new DomainError(
      'invalid_contract_input',
      `the delivery was quoted for a departure at ${String(meeting.departAt)}, not at the commit instant ${String(at)}`,
    )
  }
  const stationRefusal = deliveryTripStationRefusal(state, quotedLines, rules)
  if (stationRefusal !== null) {
    return { ok: false, refusal: stationRefusal }
  }
  const lines = quotedLines.map((line): DeliveryTripLine => ({
    side: 'deliver',
    contractId: line.contractId,
    resourceId: line.resourceId,
    quantity: line.quantity,
    totalCredits: line.rewardCredits,
    commissionCredits: 0,
  }))
  const trip: DeliveryTrip = {
    id: order.id,
    destination: 'cycler',
    contractWeekId: order.contractWeekId,
    meetingPoint: meeting.meetingPoint,
    launchedAt: at,
    arriveAt: meeting.arriveAt,
    returnAt: meeting.returnAt,
    phase: 'outbound',
    lines,
  }
  return {
    ok: true,
    trip,
    state: {
      ...state,
      inventory: debitCost(state.inventory, quantitiesOf(quotedLines)),
      tradeTrips: [...state.tradeTrips, trip],
      transitCredits: state.transitCredits + totalRewardCredits,
    },
  }
}

/** The units of the lines, by resource. */
function quantitiesOf(lines: readonly DeliveryCargoLine[]): ResourceQuantities {
  return Object.fromEntries(lines.map((line) => [line.resourceId, line.quantity]))
}
