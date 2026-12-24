import type { ResourceQuantities } from '../../construction/level-cost.js'
import { deliveryAllowed, type DeliveryTripQuote } from '../../contract/delivery.js'
import { DomainError } from '../../errors.js'
import { stationTradeDockLevel, type TradeDockRules } from '../../hub/trade-dock.js'
import type { DeliveryTrip, DeliveryTripLine } from '../../hub/trip.js'
import type { StationState } from '../state.js'
import { debitCost, resourceShortfall } from './cost.js'
import { noFreeFreighterRefusal, type NoFreeFreighter } from './freighter.js'

export interface DeliveryTripRules {
  readonly tradeDock: TradeDockRules
  readonly minTradeDockLevel: number
}

export interface DeliveryCargoLine {
  readonly resourceId: string
  readonly quantity: number
}

/** In the order in which the checks run (ADR-0011, section 11). */
export type DeliveryTripStationRefusal =
  | { readonly code: 'contract_locked'; readonly minTradeDockLevel: number }
  | NoFreeFreighter
  | { readonly code: 'cargo_capacity_exceeded'; readonly cargoUnits: number }
  | { readonly code: 'insufficient_inventory'; readonly missing: ResourceQuantities }

interface DeliveryTripOrder {
  readonly id: string
  readonly contractWeekId: string
  readonly quote: DeliveryTripQuote
}

type DeliveryTripCommitResult =
  | {
      readonly ok: true
      readonly state: StationState
      readonly trip: DeliveryTrip
    }
  | { readonly ok: false; readonly refusal: DeliveryTripStationRefusal }

/**
 * Needs neither the week nor the contracts, so the API checks it before the cycler lock. A delivery
 * trip flies home empty, so storage is never checked.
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
 * Adds a priced delivery trip (ADR-0011, section 7). The goods leave the inventory and the reward
 * enters transit at once. The caller writes the contracts' progress and contributions, and the
 * station repository posts the ledger transaction.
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

function quantitiesOf(lines: readonly DeliveryCargoLine[]): ResourceQuantities {
  return Object.fromEntries(lines.map((line) => [line.resourceId, line.quantity]))
}
