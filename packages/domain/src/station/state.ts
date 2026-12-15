import type { BuildingLevels } from '../construction/prerequisites.js'
import type { BuildingStatus } from '../construction/queue.js'
import { DomainError } from '../errors.js'
import type { Point } from '../geometry/point.js'
import {
  TRADE_TRIP_PHASES,
  tradeTripTransitCredits,
  type TradeTrip,
  type TradeTripLine,
} from '../hub/trip.js'
import { isQuantity, type Quantity } from '../quantity.js'
import { assertFactoryJob, type FactoryJob } from './factory.js'

/**
 * A construction or an upgrade in progress: the building reaches the next level at `finishAt`, its
 * level 1 when it is under construction (at level 0). Instants are whole milliseconds since the
 * Unix epoch, and `startedAt < finishAt`.
 */
export interface BuildingUpgrade {
  /** Instant the construction or the upgrade was ordered. */
  readonly startedAt: number
  /** Instant the building reaches its next level. */
  readonly finishAt: number
}

/** One building of a station. */
export interface StationBuildingState {
  /** Row id. A command that adds a building receives the id from its caller. */
  readonly id: string
  /** Building id in `buildings.json`, such as `refinery`. A station has at most one of each. */
  readonly buildingType: string
  /** Slot the building stands in, a whole number of at least 1. One building per slot. */
  readonly slotIndex: number
  /**
   * Built level, a whole number: 0 while the building is under construction, at least 1 once it is
   * built. A construction or an upgrade does not raise it until it finishes.
   */
  readonly level: number
  /**
   * The running construction (at level 0) or upgrade (from level 1), or `null` when the building is
   * idle. A building at level 0 always has one.
   */
  readonly upgrade: BuildingUpgrade | null
  /**
   * The building's factory job (ADR-0006), or `null`. Only a built building that runs blueprints
   * has one, and at most one. An upgrade does not stop it: its cycles use the level at their start.
   */
  readonly job: FactoryJob | null
}

/**
 * Amount held of each resource, by resource key, in whole units (D3). A resource the station has a
 * row for is present, also with an amount of zero, and a resource it has no row for is absent.
 *
 * The consumption remainder that each row also stores (ADR-0004) is not part of the aggregate yet:
 * it stays zero until roadmap item `P4-03` burns water and adds it here.
 */
export type StationInventory = ReadonlyMap<string, Quantity>

/**
 * The station aggregate (ADR-0003): every station-owned value that the settle sequence loads,
 * simulates, changes by a command and saves, in one immutable value. The station's timers are the
 * upgrades of its buildings, the cycles of its factory jobs and the arrival and return of its trade
 * trips.
 *
 * Mining operations are station-owned rows as well, but they are not part of the aggregate yet:
 * their deferred events change them until mining joins the simulation (roadmap item `P5-09`).
 *
 * A rule never changes a state in place. It returns a new one, so the caller still holds the state
 * it loaded and the repository can save only what differs between the two.
 */
export interface StationState {
  /** Station id. */
  readonly id: string
  /** Owner of the station. */
  readonly playerId: string
  /** Position on the world map. It never changes. */
  readonly position: Point
  /**
   * Instant up to which the station has been simulated, in whole milliseconds since the Unix
   * epoch. It never moves back (ADR-0003, section 2).
   */
  readonly lastSimulatedAt: number
  /** Buildings of the station, in ascending slot order. */
  readonly buildings: readonly StationBuildingState[]
  /** Resources held by the station. */
  readonly inventory: StationInventory
  /**
   * The station's trade trips that were not completed when it was loaded (ADR-0009, section 5), in
   * any order. A trip that the simulation completes stays here in phase `completed` until the
   * state is saved; the repository loads no completed trip, and no rule removes a trip (D20).
   */
  readonly tradeTrips: readonly TradeTrip[]
  /**
   * Balance of the owner's `wallet` account (ADR-0008, section 2), whole credits of at least zero:
   * the player's accounts are rows of the station. Zero for a player created before the ledger,
   * who has no account.
   */
  readonly walletCredits: number
  /**
   * Balance of the owner's `transit` account, whole credits of at least zero. It holds at least
   * what the `outbound` trips will release at their arrival.
   */
  readonly transitCredits: number
}

/**
 * What a building is doing, as the construction rules see it. No command constructs a building
 * yet: the build command adds it at level 1 at once until roadmap item `P2-03` gives construction
 * a time, but a stored building can already be under construction.
 *
 * @param building A building of a station.
 * @returns `constructing` while it is at level 0, `upgrading` while an upgrade runs, `idle`
 *   otherwise.
 */
export function stationBuildingStatus(building: StationBuildingState): BuildingStatus {
  if (building.upgrade === null) {
    return 'idle'
  }
  return building.level === 0 ? 'constructing' : 'upgrading'
}

/**
 * Built level of each building of a station, in the form the construction rules read
 * (`constructionBlockers`, `unmetPrerequisites`). A building under construction has level 0, so it
 * meets no prerequisite yet.
 *
 * @param state A station.
 * @returns The level of each building, by building type.
 */
export function stationBuildingLevels(state: StationState): BuildingLevels {
  return new Map(state.buildings.map((building) => [building.buildingType, building.level]))
}

/**
 * Finds the building of a type on a station.
 *
 * @param state A station.
 * @param buildingType Building id in `buildings.json`.
 * @returns The building, or `undefined` when the station has none of this type.
 */
export function findStationBuilding(
  state: StationState,
  buildingType: string,
): StationBuildingState | undefined {
  return state.buildings.find((building) => building.buildingType === buildingType)
}

/**
 * Finds the building of a type on a station, once it is built: a building under construction
 * gives none of its stats yet.
 *
 * @param state A station.
 * @param buildingType Building id in `buildings.json`.
 * @returns The building at level 1 or more, or `undefined` when the station has none of this type
 *   or it is under construction.
 */
export function findBuiltStationBuilding(
  state: StationState,
  buildingType: string,
): StationBuildingState | undefined {
  const building = findStationBuilding(state, buildingType)
  return building !== undefined && building.level >= 1 ? building : undefined
}

/**
 * Whether a trade trip still changes its station: it is `outbound` or `returning`. A station's
 * active trips are the freighters it has in flight.
 *
 * @param trip A trip of the station.
 * @returns `false` for a completed trip.
 */
export function isTradeTripActive(trip: TradeTrip): boolean {
  return trip.phase !== 'completed'
}

function invalidState(message: string): DomainError<'invalid_station_state'> {
  return new DomainError('invalid_station_state', message)
}

function assertInstant(value: number, name: string): void {
  if (!Number.isSafeInteger(value)) {
    throw invalidState(`${name} must be a whole number of milliseconds, got ${value}`)
  }
}

function assertBuilding(building: StationBuildingState): void {
  if (!Number.isSafeInteger(building.slotIndex) || building.slotIndex < 1) {
    throw invalidState(
      `building ${building.id} has slot ${building.slotIndex}, not a whole number of at least 1`,
    )
  }
  if (!Number.isInteger(building.level) || building.level < 0) {
    throw invalidState(
      `building ${building.id} has level ${building.level}, not a whole number of at least 0`,
    )
  }
  if (building.level === 0 && building.upgrade === null) {
    throw invalidState(`building ${building.id} has level 0 but is not under construction`)
  }
  if (building.level === 0 && building.job !== null) {
    throw invalidState(`building ${building.id} is under construction and cannot run a factory job`)
  }
  if (building.upgrade !== null) {
    assertInstant(building.upgrade.startedAt, `upgrade start of building ${building.id}`)
    assertInstant(building.upgrade.finishAt, `upgrade finish of building ${building.id}`)
    if (building.upgrade.finishAt <= building.upgrade.startedAt) {
      throw invalidState(`the upgrade of building ${building.id} finishes before it starts`)
    }
  }
  if (building.job !== null) {
    assertFactoryJob(building, building.job)
  }
}

function assertCredits(value: number, name: string): void {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw invalidState(`${name} must be a whole number of credits of at least 0, got ${value}`)
  }
}

function assertTradeTripLine(tripId: string, line: TradeTripLine): void {
  const where = `line ${line.resourceId} of trade trip ${tripId}`
  if (line.side !== 'sale' && line.side !== 'purchase') {
    throw invalidState(`${where} has the unknown side ${String(line.side)}`)
  }
  if (!Number.isSafeInteger(line.quantity) || line.quantity < 1) {
    throw invalidState(`${where} has ${line.quantity} units, not a whole number of at least 1`)
  }
  assertCredits(line.totalCredits, `the total of ${where}`)
  assertCredits(line.commissionCredits, `the commission of ${where}`)
  if (line.commissionCredits > line.totalCredits) {
    throw invalidState(`${where} has a commission above its total`)
  }
  if (line.side === 'purchase' && line.commissionCredits !== 0) {
    throw invalidState(`${where} is a purchase with a commission`)
  }
}

function assertTradeTrip(trip: TradeTrip, lastSimulatedAt: number): void {
  if (!(TRADE_TRIP_PHASES as readonly string[]).includes(trip.phase)) {
    throw invalidState(`trade trip ${trip.id} has the unknown phase ${String(trip.phase)}`)
  }
  assertInstant(trip.launchedAt, `launch of trade trip ${trip.id}`)
  assertInstant(trip.arriveAt, `arrival of trade trip ${trip.id}`)
  assertInstant(trip.returnAt, `return of trade trip ${trip.id}`)
  if (
    trip.arriveAt < trip.launchedAt ||
    trip.returnAt - trip.arriveAt !== trip.arriveAt - trip.launchedAt
  ) {
    throw invalidState(`trade trip ${trip.id} does not have two legs of one duration`)
  }
  if (trip.phase === 'returning' && trip.arriveAt > lastSimulatedAt) {
    throw invalidState(`trade trip ${trip.id} is returning before its arrival`)
  }
  if (trip.phase === 'completed' && trip.returnAt > lastSimulatedAt) {
    throw invalidState(`trade trip ${trip.id} is completed before its return`)
  }
  if (trip.lines.length === 0) {
    throw invalidState(`trade trip ${trip.id} has no line`)
  }
  const resources = new Set<string>()
  for (const line of trip.lines) {
    if (resources.has(line.resourceId)) {
      throw invalidState(`trade trip ${trip.id} has two lines of ${line.resourceId}`)
    }
    resources.add(line.resourceId)
    assertTradeTripLine(trip.id, line)
  }
}

function assertTradeTrips(state: StationState): void {
  const ids = new Set<string>()
  let pendingRelease = 0
  for (const trip of state.tradeTrips) {
    if (ids.has(trip.id)) {
      throw invalidState(`trade trip id ${trip.id} appears twice`)
    }
    ids.add(trip.id)
    assertTradeTrip(trip, state.lastSimulatedAt)
    if (trip.phase === 'outbound') {
      pendingRelease += tradeTripTransitCredits(trip.lines)
    }
  }
  assertCredits(state.walletCredits, 'walletCredits')
  assertCredits(state.transitCredits, 'transitCredits')
  if (state.transitCredits < pendingRelease) {
    throw invalidState(
      `the transit account holds ${state.transitCredits} credits, less than the ${pendingRelease} that the outbound trade trips release`,
    )
  }
}

/**
 * Checks the invariants of a station aggregate. The repository calls it on every state it loads
 * and on every state it is asked to save, so a rule that breaks one fails before anything is
 * written.
 *
 * The invariants: `lastSimulatedAt` and the upgrade instants are whole milliseconds; every
 * upgrade finishes after it starts; buildings are in strictly ascending slot order (so no two
 * share a slot), have distinct ids and distinct types, sit in a slot of at least 1 and have a
 * whole level of at least 0; a building at level 0 is under construction (it has a running
 * construction) and has no factory job; every inventory amount is a `Quantity`, a whole number of at least
 * zero within the safe integer range; every factory job meets the invariants of
 * `assertFactoryJob` (whole counts, a batch target not passed, remainders from 0 to 999, a running
 * cycle of whole milliseconds, a known blocked reason, and no `pending` job); trade trips have
 * distinct ids, a known phase, instants of whole milliseconds with two legs of one duration, a
 * phase that the station has reached (a `returning` trip has arrived by `lastSimulatedAt`, a
 * `completed` one has returned), and at least one line, each commodity once, with a whole quantity
 * of at least 1, whole credits of at least zero and a commission at most the total, zero on a
 * purchase; the two balances are whole credits of at least zero, and the transit balance covers
 * what the `outbound` trips release (`tradeTripTransitCredits`).
 *
 * @param state The state to check.
 * @throws DomainError `invalid_station_state` naming the first invariant that does not hold.
 */
export function assertStationState(state: StationState): void {
  assertInstant(state.lastSimulatedAt, 'lastSimulatedAt')

  const ids = new Set<string>()
  const types = new Set<string>()
  let previousSlot = 0
  for (const building of state.buildings) {
    assertBuilding(building)
    if (building.slotIndex <= previousSlot) {
      throw invalidState(
        `buildings must be in strictly ascending slot order, slot ${building.slotIndex} follows slot ${previousSlot}`,
      )
    }
    if (ids.has(building.id)) {
      throw invalidState(`building id ${building.id} appears twice`)
    }
    if (types.has(building.buildingType)) {
      throw invalidState(`building type ${building.buildingType} appears twice`)
    }
    previousSlot = building.slotIndex
    ids.add(building.id)
    types.add(building.buildingType)
  }

  for (const [resourceKey, amount] of state.inventory) {
    if (!isQuantity(amount)) {
      throw invalidState(
        `inventory amount of ${resourceKey} must be a whole number of at least 0, got ${String(amount)}`,
      )
    }
  }

  assertTradeTrips(state)
}
