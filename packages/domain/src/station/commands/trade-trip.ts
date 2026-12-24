import type { ResourceQuantities } from '../../construction/level-cost.js'
import { distanceUnits, type Point } from '../../geometry/point.js'
import { stationTradeDockLevel, type Freighter, type TradeDockRules } from '../../hub/trade-dock.js'
import {
  tradeTripCargoHome,
  tradeTripCommitCredits,
  type HubTradeTrip,
  type HubTradeTripLine,
  type TripQuote,
} from '../../hub/trip.js'
import { travelDurationMs } from '../../mining/durations.js'
import type { TradeSide } from '../../trip/lines.js'
import { isTradeTripActive, type StationState } from '../state.js'
import {
  exceedsCapacity,
  storageCapacityCm3,
  unitVolumeCm3,
  type StorageRules,
} from '../storage.js'
import { debitCost, resourceShortfall } from './cost.js'
import { noFreeFreighterRefusal, type NoFreeFreighter } from './freighter.js'

export interface TradeTripRules {
  readonly tradeDock: TradeDockRules
  readonly storage: StorageRules
}

interface TradeTripCargoLine {
  readonly resourceId: string
  readonly side: TradeSide
  readonly quantity: number
}

/** In the order in which the checks run (ADR-0009, section 8). */
type TradeTripStationRefusal =
  | { readonly code: 'trade_dock_required' }
  | NoFreeFreighter
  | { readonly code: 'cargo_capacity_exceeded'; readonly cargoUnits: number }
  | { readonly code: 'insufficient_inventory'; readonly missing: ResourceQuantities }
  | { readonly code: 'storage_full' }

/** `insufficient_funds`: the wallet cannot pay what the trip's own proceeds leave open. */
export type TradeTripCommitRefusal =
  TradeTripStationRefusal | { readonly code: 'insufficient_funds'; readonly missingCredits: number }

interface TradeTripOrder {
  readonly id: string
  readonly hubId: string
  readonly legMs: number
  /** Priced under the hub lock. The commit fixes the prices for good. */
  readonly quote: TripQuote
}

type TradeTripCommitResult =
  | {
      readonly ok: true
      readonly state: StationState
      readonly trip: HubTradeTrip
    }
  | { readonly ok: false; readonly refusal: TradeTripCommitRefusal }

/** The return leg lasts as long. */
export function tradeTripLegMs(station: Point, hub: Point, freighter: Freighter): number {
  return travelDurationMs(distanceUnits(station, hub), freighter.moveSpeedUnitsPerMin)
}

/** Needs neither the hub nor its prices, so the API checks it before the hub lock. */
export function tradeTripStationRefusal(
  state: StationState,
  lines: readonly TradeTripCargoLine[],
  rules: TradeTripRules,
): TradeTripStationRefusal | null {
  const level = stationTradeDockLevel(state, rules.tradeDock)
  if (level === 0) {
    return { code: 'trade_dock_required' }
  }
  const noFreighter = noFreeFreighterRefusal(state, rules.tradeDock, level)
  if (noFreighter !== null) {
    return noFreighter
  }
  const { cargoUnits } = rules.tradeDock.freighter
  if (unitsOf(lines, 'sale') > cargoUnits || unitsOf(lines, 'purchase') > cargoUnits) {
    return { code: 'cargo_capacity_exceeded', cargoUnits }
  }
  const sold = quantitiesOf(lines, 'sale')
  const missing = resourceShortfall(state.inventory, sold)
  if (Object.keys(missing).length > 0) {
    return { code: 'insufficient_inventory', missing }
  }
  if (purchaseOverflowsStorage(state, lines, sold, rules.storage)) {
    return { code: 'storage_full' }
  }
  return null
}

/**
 * Adds a priced trip (ADR-0009, section 5). The goods sold leave the inventory at once, and the
 * wallet pays what the net proceeds do not. The caller writes the hub's stocks, and the station
 * repository posts the ledger transaction.
 */
export function commitTradeTrip(
  state: StationState,
  at: number,
  order: TradeTripOrder,
  rules: TradeTripRules,
): TradeTripCommitResult {
  const stationRefusal = tradeTripStationRefusal(state, order.quote.lines, rules)
  if (stationRefusal !== null) {
    return { ok: false, refusal: stationRefusal }
  }
  const lines = order.quote.lines.map((line): HubTradeTripLine => ({
    resourceId: line.resourceId,
    side: line.side,
    quantity: line.quantity,
    totalCredits: line.totalCredits,
    commissionCredits: line.commissionCredits,
  }))
  const credits = tradeTripCommitCredits(lines)
  if (credits.purchaseFromWalletCredits > state.walletCredits) {
    return {
      ok: false,
      refusal: {
        code: 'insufficient_funds',
        missingCredits: credits.purchaseFromWalletCredits - state.walletCredits,
      },
    }
  }

  const trip: HubTradeTrip = {
    id: order.id,
    destination: 'hub',
    hubId: order.hubId,
    launchedAt: at,
    arriveAt: at + order.legMs,
    returnAt: at + 2 * order.legMs,
    phase: 'outbound',
    lines,
  }
  return {
    ok: true,
    trip,
    state: {
      ...state,
      inventory: debitCost(state.inventory, quantitiesOf(lines, 'sale')),
      tradeTrips: [...state.tradeTrips, trip],
      walletCredits: state.walletCredits - credits.purchaseFromWalletCredits,
      transitCredits: state.transitCredits + credits.transitCredits,
    },
  }
}

function unitsOf(lines: readonly TradeTripCargoLine[], side: TradeSide): number {
  return lines.reduce((sum, line) => (line.side === side ? sum + line.quantity : sum), 0)
}

function quantitiesOf(lines: readonly TradeTripCargoLine[], side: TradeSide): ResourceQuantities {
  return Object.fromEntries(
    lines.filter((line) => line.side === side).map((line) => [line.resourceId, line.quantity]),
  )
}

/**
 * The goods that the active trips bring home count too. A trip that buys nothing never overflows,
 * so a station over capacity can still sell.
 */
function purchaseOverflowsStorage(
  state: StationState,
  lines: readonly TradeTripCargoLine[],
  sold: ResourceQuantities,
  storage: StorageRules,
): boolean {
  const bought = quantitiesOf(lines, 'purchase')
  if (Object.keys(bought).length === 0) {
    return false
  }
  const amounts: number[] = []
  const volumes: number[] = []
  const add = (resourceId: string, units: number) => {
    amounts.push(units)
    volumes.push(unitVolumeCm3(resourceId, storage))
  }
  for (const [resourceId, held] of state.inventory) {
    add(resourceId, held - (sold[resourceId] ?? 0))
  }
  for (const trip of state.tradeTrips.filter(isTradeTripActive)) {
    for (const [resourceId, units] of tradeTripCargoHome(trip.lines)) {
      add(resourceId, units)
    }
  }
  for (const [resourceId, units] of Object.entries(bought)) {
    add(resourceId, units)
  }
  return exceedsCapacity(amounts, volumes, storageCapacityCm3(state.buildings, storage))
}
