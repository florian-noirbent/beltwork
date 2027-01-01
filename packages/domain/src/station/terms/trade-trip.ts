import {
  isDeliveryTrip,
  isHelpTrip,
  tradeTripCargoHome,
  tradeTripNextChangeAt,
  tradeTripTransitCredits,
  type TradeTrip,
} from '../../hub/trip.js'
import { addQuantities, toQuantity, type Quantity } from '../../quantity.js'
import { DomainError } from '../../errors.js'
import type {
  DeliveryTripArrivedEntry,
  DeliveryTripReturnedEntry,
  HelpTripReturnedEntry,
  TradeTripArrivedEntry,
  TradeTripReturnedEntry,
} from '../journal.js'
import type { StationState } from '../state.js'
import type { StationSimulation, StationTerm } from '../term.js'

type TradeTripEntry =
  | TradeTripArrivedEntry
  | TradeTripReturnedEntry
  | DeliveryTripArrivedEntry
  | DeliveryTripReturnedEntry
  | HelpTripReturnedEntry

function earliestTripChange(state: StationState): number | null {
  let earliest: number | null = null
  for (const trip of state.tradeTrips) {
    const at = tradeTripNextChangeAt(trip)
    if (at !== null && (earliest === null || at < earliest)) {
      earliest = at
    }
  }
  return earliest
}

function byInstantThenTrip(left: TradeTripEntry, right: TradeTripEntry): number {
  if (left.occurredAt !== right.occurredAt) {
    return left.occurredAt - right.occurredAt
  }
  return left.tripId < right.tripId ? -1 : left.tripId > right.tripId ? 1 : 0
}

class TripSteps {
  walletCredits: number
  transitCredits: number
  readonly inventory: Map<string, Quantity>
  readonly journal: TradeTripEntry[] = []

  constructor(state: StationState) {
    this.walletCredits = state.walletCredits
    this.transitCredits = state.transitCredits
    this.inventory = new Map(state.inventory)
  }

  arrive(trip: TradeTrip): TradeTrip {
    if (isHelpTrip(trip)) {
      // The receiving station dates the arrival in its own journal.
      return { ...trip, phase: 'returning' }
    }
    const released = tradeTripTransitCredits(trip.lines)
    if (released > this.transitCredits) {
      // `assertStationState` keeps the transit balance above what the outbound trips release.
      throw new DomainError(
        'invalid_station_state',
        `trade trip ${trip.id} releases ${released} credits, but transit holds ${this.transitCredits}`,
      )
    }
    this.transitCredits -= released
    this.walletCredits += released
    this.journal.push(
      isDeliveryTrip(trip)
        ? {
            kind: 'delivery_trip_arrived',
            occurredAt: trip.arriveAt,
            tripId: trip.id,
            contractWeekId: trip.contractWeekId,
            rewardCredits: released,
          }
        : {
            kind: 'trade_trip_arrived',
            occurredAt: trip.arriveAt,
            tripId: trip.id,
            hubId: trip.hubId,
            releasedCredits: released,
          },
    )
    return { ...trip, phase: 'returning' }
  }

  /** The goods enter the inventory whatever the storage capacity. */
  returnHome(trip: TradeTrip): TradeTrip {
    if (isHelpTrip(trip)) {
      this.journal.push({
        kind: 'help_trip_returned',
        occurredAt: trip.returnAt,
        tripId: trip.id,
        helpRequestId: trip.helpRequestId,
      })
      return { ...trip, phase: 'completed' }
    }
    if (isDeliveryTrip(trip)) {
      this.journal.push({
        kind: 'delivery_trip_returned',
        occurredAt: trip.returnAt,
        tripId: trip.id,
        contractWeekId: trip.contractWeekId,
      })
      return { ...trip, phase: 'completed' }
    }
    const cargo = tradeTripCargoHome(trip.lines)
    for (const [resourceId, units] of cargo) {
      const held = this.inventory.get(resourceId) ?? toQuantity(0)
      this.inventory.set(resourceId, addQuantities(held, toQuantity(units, resourceId)))
    }
    this.journal.push({
      kind: 'trade_trip_returned',
      occurredAt: trip.returnAt,
      tripId: trip.id,
      hubId: trip.hubId,
      cargo,
    })
    return { ...trip, phase: 'completed' }
  }
}

/**
 * Freighter trips (ADR-0009, section 5, and ADR-0011, section 7). At `arriveAt` the credits in
 * transit move to the wallet, and at `returnAt` the goods bought enter the inventory. Everything
 * was fixed at the commit, so the settle never reads the hub, the contract or the cycler. The
 * station repository posts the `transit_release` to the ledger.
 */
export const tradeTripTerm: StationTerm = {
  name: 'trade_trip',
  step: 'arrivals',

  nextChangeAt(state: StationState): number | null {
    return earliestTripChange(state)
  },

  applyAt(state: StationState, at: number): StationSimulation {
    const next = earliestTripChange(state)
    if (next === null || next > at) {
      return { state, journal: [] }
    }
    const steps = new TripSteps(state)
    const tradeTrips = state.tradeTrips.map((trip) => {
      let current = trip
      if (current.phase === 'outbound' && current.arriveAt <= at) {
        current = steps.arrive(current)
      }
      if (current.phase === 'returning' && current.returnAt <= at) {
        current = steps.returnHome(current)
      }
      return current
    })
    return {
      state: {
        ...state,
        tradeTrips,
        walletCredits: steps.walletCredits,
        transitCredits: steps.transitCredits,
        inventory: steps.inventory,
      },
      journal: steps.journal.sort(byInstantThenTrip),
    }
  },
}
