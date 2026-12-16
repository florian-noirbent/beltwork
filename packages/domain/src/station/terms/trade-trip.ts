import {
  isDeliveryTrip,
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

/** The earliest instant at which a trade trip of the station changes, or `null`. */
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

/** Journal entries in time order, and by trip id at one instant, whatever the order of the trips. */
function byInstantThenTrip(left: TradeTripEntry, right: TradeTripEntry): number {
  if (left.occurredAt !== right.occurredAt) {
    return left.occurredAt - right.occurredAt
  }
  return left.tripId < right.tripId ? -1 : left.tripId > right.tripId ? 1 : 0
}

/**
 * Applies the steps of the trips that are due at or before `at` to a working copy of the
 * balances and the inventory.
 */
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

  /**
   * The arrival at the hub or at the cycler: what the trip left in transit, net proceeds or the
   * delivery reward, moves to the wallet.
   */
  arrive(trip: TradeTrip): TradeTrip {
    const released = tradeTripTransitCredits(trip.lines)
    if (released > this.transitCredits) {
      // assertStationState keeps the transit balance above what the outbound trips release.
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

  /**
   * The return home: the goods bought enter the inventory, whatever the storage capacity. A
   * delivery trip brings nothing home.
   */
  returnHome(trip: TradeTrip): TradeTrip {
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
 * Freighter trips, step `arrivals` (ADR-0009, section 5, and ADR-0011, section 7). At a trip's
 * `arriveAt` what it left in transit (`tradeTripTransitCredits`: the net proceeds of a trip to a
 * hub, the reward of a delivery trip) moves to the wallet and the trip is `returning`; at its
 * `returnAt` the goods of its purchase lines enter the inventory, above the storage capacity too
 * (D7), and the trip is `completed`, its freighter free. A delivery trip comes home empty. Each
 * step writes a journal entry dated at its own instant, however late the station is settled, and
 * runs once: the phase records that it ran.
 *
 * The term reads only the trips, the two balances and the inventory: the price or reward of every
 * line and the times of every trip were fixed at commit, so the settle never reads or locks the
 * hub, the contract or the contract week, and never computes where the cycler is. The credits move
 * inside the state; the station repository posts the matching `transit_release` to the ledger,
 * dated `arriveAt`.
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
