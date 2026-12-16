import type { ResourceQuantities } from '../../construction/level-cost.js'
import { distanceUnits, type Point } from '../../geometry/point.js'
import {
  maxActiveFreighters,
  stationTradeDockLevel,
  type Freighter,
  type TradeDockRules,
} from '../../hub/trade-dock.js'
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

/**
 * The trip commit of a station (ADR-0009, sections 5 and 8): the checks of the settled station
 * before the hub is locked, and the command that adds a priced trip to it.
 */

/** The rules a trip commit reads: the Trade Dock and the storage. */
export interface TradeTripRules {
  readonly tradeDock: TradeDockRules
  readonly storage: StorageRules
}

/** What a trip asks of a station: the units of each line, by side. */
export interface TradeTripCargoLine {
  readonly resourceId: string
  readonly side: TradeSide
  /** Units, a whole number of at least 1. */
  readonly quantity: number
}

/**
 * Why a station cannot send a trip, in the order the checks run (step 2 of ADR-0009, section 8).
 * The codes are the error codes of `POST /v1/trade/trips`.
 *
 * - `trade_dock_required`: the station has no built Trade Dock.
 * - `no_free_freighter`: every freighter of the dock is on a trip.
 * - `cargo_capacity_exceeded`: the goods sold, or the goods bought, are more units than the
 *   freighter carries on one leg.
 * - `insufficient_inventory`: the station holds less than it sells, with the units missing.
 * - `storage_full`: the goods bought, with the freight already on its way back, would not fit in
 *   the storage after the goods sold have left.
 */
export type TradeTripStationRefusal =
  | { readonly code: 'trade_dock_required' }
  | { readonly code: 'no_free_freighter'; readonly maxActiveFreighters: number }
  | { readonly code: 'cargo_capacity_exceeded'; readonly cargoUnits: number }
  | { readonly code: 'insufficient_inventory'; readonly missing: ResourceQuantities }
  | { readonly code: 'storage_full' }

/**
 * Why a priced trip cannot be committed: a refusal of the station, or `insufficient_funds` when
 * the wallet cannot pay the part of the purchases that the trip's own net proceeds leave open.
 */
export type TradeTripCommitRefusal =
  TradeTripStationRefusal | { readonly code: 'insufficient_funds'; readonly missingCredits: number }

/** What the trip commit needs beside the station: the new trip's id, hub, leg and prices. */
export interface TradeTripOrder {
  /** Id of the new trip. The caller generates it. */
  readonly id: string
  /** Hub id in `hubs.json`. */
  readonly hubId: string
  /** Duration of one leg (`tradeTripLegMs`), in whole milliseconds. */
  readonly legMs: number
  /** The lines priced under the hub lock (`quoteTrip`), which the commit fixes for good (D19). */
  readonly quote: TripQuote
}

/** A committed trip, or why it is refused. */
export type TradeTripCommitResult =
  | {
      readonly ok: true
      /** The station with the trip added, the goods sold taken and the credits moved. */
      readonly state: StationState
      /** The new trip, `outbound`. */
      readonly trip: HubTradeTrip
    }
  | { readonly ok: false; readonly refusal: TradeTripCommitRefusal }

/**
 * Duration of one leg of a trip: the time the station's freighter needs to fly from the station to
 * the hub, rounded up to the next millisecond (`travelDurationMs`). The return leg lasts as long.
 *
 * @param station Position of the station.
 * @param hub Position of the hub.
 * @param freighter The freighter of the Trade Dock.
 * @returns Whole milliseconds, at least zero.
 */
export function tradeTripLegMs(station: Point, hub: Point, freighter: Freighter): number {
  return travelDurationMs(distanceUnits(station, hub), freighter.moveSpeedUnitsPerMin)
}

/**
 * The first reason a station cannot send a trip with these lines, from the station alone (step 2
 * of ADR-0009, section 8): it needs neither the hub nor its prices, so the API checks it before it
 * takes the hub lock. The checks run in the order of `TradeTripStationRefusal`.
 *
 * @param state The station, settled to the commit instant.
 * @param lines The lines of the trip, each commodity at most once.
 * @param rules The Trade Dock and storage rules.
 * @returns The refusal, or `null` when the station can send the trip.
 */
export function tradeTripStationRefusal(
  state: StationState,
  lines: readonly TradeTripCargoLine[],
  rules: TradeTripRules,
): TradeTripStationRefusal | null {
  const level = stationTradeDockLevel(state, rules.tradeDock)
  if (level === 0) {
    return { code: 'trade_dock_required' }
  }
  const freighters = maxActiveFreighters(rules.tradeDock, level)
  if (state.tradeTrips.filter(isTradeTripActive).length >= freighters) {
    return { code: 'no_free_freighter', maxActiveFreighters: freighters }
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
 * The trip commit (`POST /v1/trade/trips`, ADR-0009, section 5): adds a priced trip to a station.
 * It checks the station again (`tradeTripStationRefusal`), then the wallet: the net proceeds of the
 * trip pay its purchases first, and the wallet must hold the rest (`insufficient_funds`). The trip
 * starts `outbound` at `at`, reaches the hub one leg later and is home after a second leg of the
 * same duration. At once, the goods sold leave the inventory, the wallet pays its part of the
 * purchases and what the trip leaves in transit (`tradeTripCommitCredits`) is added to the transit
 * balance. The goods bought enter the inventory at the trip's return, and the transit credits move
 * to the wallet at its arrival (the trip term of the simulation).
 *
 * The hub's stock and the ledger transaction of the commit are not part of the station: the
 * caller writes the stocks, and the station repository posts the ledger transaction of a trip it
 * inserts.
 *
 * @example
 * // ADR-0009, section 10: a station with 100 metal plates and 10 000 credits, a leg of 15 minutes.
 * commitTradeTrip(station, at, { id, hubId: 'moon_relay', legMs: 900_000, quote }, rules)
 * // { ok: true, trip: { phase: 'outbound', arriveAt: at + 900_000, ... },
 * //   state: { transitCredits: 22_909, walletCredits: 10_000, ... } }
 *
 * @param state The station, settled to `at`. It is not changed.
 * @param at The settle instant, in whole milliseconds since the Unix epoch.
 * @param order The trip's id, hub, leg and priced lines.
 * @param rules The Trade Dock and storage rules.
 * @returns The new state and the trip, or the first refusal.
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

/** Sum of the units of the lines of one side. */
function unitsOf(lines: readonly TradeTripCargoLine[], side: TradeSide): number {
  return lines.reduce((sum, line) => (line.side === side ? sum + line.quantity : sum), 0)
}

/** The units of the lines of one side, by resource. */
function quantitiesOf(lines: readonly TradeTripCargoLine[], side: TradeSide): ResourceQuantities {
  return Object.fromEntries(
    lines.filter((line) => line.side === side).map((line) => [line.resourceId, line.quantity]),
  )
}

/**
 * Whether the purchases of a trip would not fit in the storage at commit (ADR-0009, section 5):
 * the inventory without the goods sold, the goods the active trips bring home and the goods of
 * this trip need more room than the capacity. A trip that buys nothing never overflows, so a
 * station over capacity can still sell.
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
