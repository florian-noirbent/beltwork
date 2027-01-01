import {
  assertStationState,
  TRADE_TRIP_PHASES,
  tradeTripCommitCredits,
  type MiningOperation,
  type StationState,
  type TradeTrip,
} from '@beltwork/domain'
import { byId } from './diff-by-key.js'
import { tradeTripCommitEqual, transitReleases, type TransitRelease } from './trade-trip-rows.js'

/** The credits that a save posts to the ledger for the trade trips of a station. */
export interface TripCreditMoves {
  /** What the trips that left `outbound` release from transit. */
  readonly releases: readonly TransitRelease[]
  /** The trips that `next` adds. */
  readonly commits: readonly TradeTrip[]
}

/** Refuses a `next` that is not a later state of the station of `loaded`. */
export function assertSuccessor(loaded: StationState, next: StationState): void {
  assertStationState(next)
  if (next.id !== loaded.id || next.playerId !== loaded.playerId) {
    throw new Error(
      `cannot save station ${next.id} over station ${loaded.id}: the id and owner of a station never change`,
    )
  }
  if (
    loaded.course === null &&
    (next.position.x !== loaded.position.x || next.position.y !== loaded.position.y)
  ) {
    throw new Error(`cannot move station ${next.id}, which was parked: only a course moves it`)
  }
  if (next.lastSimulatedAt < loaded.lastSimulatedAt) {
    throw new Error(
      `cannot move station ${next.id} back in time from ${loaded.lastSimulatedAt} to ${next.lastSimulatedAt} (ADR-0003, section 2)`,
    )
  }
  const nextOperations = byId(next.miningOperations)
  for (const before of loaded.miningOperations) {
    const after = nextOperations.get(before.id)
    if (after === undefined) {
      throw new Error(
        `cannot save station ${next.id} without its mining operation ${before.id}: an operation stays in the state until it is saved complete`,
      )
    }
    if (!sameLaunch(before, after)) {
      throw new Error(
        `cannot save mining operation ${before.id} of station ${next.id} with another asteroid, launch instant, cargo capacity, flight time or launch estimate`,
      )
    }
  }
  assertTripSuccessors(loaded, next)
  const crates = new Set(loaded.incomingCrates.map((crate) => crate.id))
  for (const crate of next.incomingCrates) {
    if (!crates.has(crate.id)) {
      throw new Error(
        `cannot add help crate ${crate.id} to station ${next.id}: only the send of the crate writes it`,
      )
    }
  }
  for (const crate of loaded.incomingCrates) {
    if (crate.arriveAt > next.lastSimulatedAt && !next.incomingCrates.includes(crate)) {
      throw new Error(`cannot drop help crate ${crate.id} of station ${next.id} before it arrives`)
    }
  }
}

function assertTripSuccessors(loaded: StationState, next: StationState): void {
  const nextById = byId(next.tradeTrips)
  for (const added of addedTrips(loaded, next)) {
    if (added.phase !== 'outbound' || added.launchedAt !== next.lastSimulatedAt) {
      throw new Error(
        `cannot save trade trip ${added.id} of station ${next.id}: a trip is added only by its commit, outbound and launched at the settle instant ${next.lastSimulatedAt}`,
      )
    }
  }
  for (const before of loaded.tradeTrips) {
    const after = nextById.get(before.id)
    if (after === undefined) {
      throw new Error(
        `cannot drop trade trip ${before.id} of station ${next.id}: a committed trip is never recalled (D20)`,
      )
    }
    if (!tradeTripCommitEqual(before, after)) {
      throw new Error(
        `cannot change trade trip ${before.id} of station ${next.id}: only its phase changes after the commit`,
      )
    }
    if (TRADE_TRIP_PHASES.indexOf(after.phase) < TRADE_TRIP_PHASES.indexOf(before.phase)) {
      throw new Error(
        `cannot move trade trip ${before.id} of station ${next.id} back from ${before.phase} to ${after.phase}`,
      )
    }
  }
}

/**
 * The releases and trip commits between two states. Balances change only by posting them, so a
 * `next` whose balances they do not explain exactly is refused.
 */
export function creditMovesBetween(loaded: StationState, next: StationState): TripCreditMoves {
  const releases = transitReleases(loaded.tradeTrips, byId(next.tradeTrips))
  const commits = addedTrips(loaded, next)
  const released = releases.reduce((sum, release) => sum + release.credits, 0)
  let paidFromWallet = 0
  let leftInTransit = 0
  for (const trip of commits) {
    const credits = tradeTripCommitCredits(trip.lines)
    paidFromWallet += credits.purchaseFromWalletCredits
    leftInTransit += credits.transitCredits
  }
  if (
    next.walletCredits !== loaded.walletCredits + released - paidFromWallet ||
    next.transitCredits !== loaded.transitCredits - released + leftInTransit
  ) {
    throw new Error(
      `cannot save the balances of station ${next.id}: wallet ${loaded.walletCredits} to ${next.walletCredits} and transit ${loaded.transitCredits} to ${next.transitCredits} do not match the ${released} credits that its trade trips released and the ${commits.length} trips it committed`,
    )
  }
  return { releases, commits }
}

/** Whether two states of an operation keep the columns that a save never updates. */
function sameLaunch(before: MiningOperation, after: MiningOperation): boolean {
  return (
    before.asteroidId === after.asteroidId &&
    before.asteroidTemplateId === after.asteroidTemplateId &&
    before.startedAt === after.startedAt &&
    before.cargoCapacity === after.cargoCapacity &&
    before.travelMs === after.travelMs &&
    before.miningRateUnitsPerMin === after.miningRateUnitsPerMin &&
    before.estimatedAsteroidRemainingUnits === after.estimatedAsteroidRemainingUnits &&
    before.asteroidRemainingUnitsAtLaunch === after.asteroidRemainingUnitsAtLaunch
  )
}

/** The trips a commit added, in the order of `next`. */
function addedTrips(loaded: StationState, next: StationState): TradeTrip[] {
  const loadedById = byId(loaded.tradeTrips)
  return next.tradeTrips.filter((trip) => !loadedById.has(trip.id))
}
