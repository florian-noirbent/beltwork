import type { ResourceQuantities } from '../../construction/level-cost.js'
import { DomainError } from '../../errors.js'
import type { Point } from '../../geometry/point.js'
import type { HelpCrateLine } from '../../help/crates.js'
import { stationTradeDockLevel, type TradeDockRules } from '../../hub/trade-dock.js'
import type { HelpTrip } from '../../hub/trip.js'
import type { StationState } from '../state.js'
import { debitCost, resourceShortfall } from './cost.js'
import { noFreeFreighterRefusal, type NoFreeFreighter } from './freighter.js'

/** In the order in which the checks run (ADR-0023). */
export type HelpTripRefusal =
  | { readonly code: 'trade_dock_required' }
  | NoFreeFreighter
  | { readonly code: 'cargo_capacity_exceeded'; readonly cargoUnits: number }
  | { readonly code: 'insufficient_inventory'; readonly missing: ResourceQuantities }

interface HelpTripOrder {
  readonly id: string
  readonly helpRequestId: string
  /** Where the receiving station is at the commit. */
  readonly target: Point
  /** The return leg lasts as long. */
  readonly legMs: number
  /** The whole crate: a part of it is never sent. */
  readonly lines: readonly HelpCrateLine[]
}

type HelpTripCommitResult =
  | { readonly ok: true; readonly state: StationState; readonly trip: HelpTrip }
  | { readonly ok: false; readonly refusal: HelpTripRefusal }

/**
 * Sends a help crate with a freighter of the station. The goods leave the inventory at once and no
 * credits move. The caller adds the crate to the receiving station.
 */
export function commitHelpTrip(
  state: StationState,
  at: number,
  order: HelpTripOrder,
  tradeDock: TradeDockRules,
): HelpTripCommitResult {
  if (order.lines.length === 0) {
    throw new DomainError('invalid_trade_input', 'a help crate is never empty')
  }
  const level = stationTradeDockLevel(state, tradeDock)
  if (level === 0) {
    return { ok: false, refusal: { code: 'trade_dock_required' } }
  }
  const noFreighter = noFreeFreighterRefusal(state, tradeDock, level)
  if (noFreighter !== null) {
    return { ok: false, refusal: noFreighter }
  }
  const { cargoUnits } = tradeDock.freighter
  if (order.lines.reduce((sum, line) => sum + line.quantity, 0) > cargoUnits) {
    return { ok: false, refusal: { code: 'cargo_capacity_exceeded', cargoUnits } }
  }
  const goods = Object.fromEntries(order.lines.map((line) => [line.resourceId, line.quantity]))
  const missing = resourceShortfall(state.inventory, goods)
  if (Object.keys(missing).length > 0) {
    return { ok: false, refusal: { code: 'insufficient_inventory', missing } }
  }

  const trip: HelpTrip = {
    id: order.id,
    destination: 'station',
    helpRequestId: order.helpRequestId,
    meetingPoint: order.target,
    launchedAt: at,
    arriveAt: at + order.legMs,
    returnAt: at + 2 * order.legMs,
    phase: 'outbound',
    lines: order.lines.map((line) => ({
      side: 'help',
      resourceId: line.resourceId,
      quantity: line.quantity,
      totalCredits: 0,
      commissionCredits: 0,
    })),
  }
  return {
    ok: true,
    trip,
    state: {
      ...state,
      inventory: debitCost(state.inventory, goods),
      tradeTrips: [...state.tradeTrips, trip],
    },
  }
}
