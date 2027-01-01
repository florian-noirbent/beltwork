import type { BuildingLevels } from '../construction/prerequisites.js'
import type { BuildingStatus } from '../construction/queue.js'
import type { WaitingBuild } from '../construction/waiting-build.js'
import { DomainError } from '../errors.js'
import type { Point } from '../geometry/point.js'
import {
  isDeliveryTrip,
  isDeliveryTripLine,
  isHelpTrip,
  TRADE_TRIP_PHASES,
  tradeTripTransitCredits,
  type TradeTrip,
  type TradeTripLine,
} from '../hub/trip.js'
import type { StationCourse } from '../map/station-course.js'
import {
  assertMiningOperation,
  isMiningOperationActive,
  type MiningOperation,
} from '../mining/operation.js'
import type { LockedAsteroid, WaitingTrip } from '../mining/waiting-trip.js'
import { isQuantity, MILLIONTHS_PER_UNIT, type Quantity } from '../quantity.js'
import { assertStationConditionRecords, type StationConditionRecords } from './conditions.js'
import { assertFactoryJob, type FactoryJob } from './factory.js'

/** A construction or an upgrade in progress: the building reaches its next level at `finishAt`. */
interface BuildingUpgrade {
  readonly startedAt: number
  readonly finishAt: number
}

export interface StationBuildingState {
  readonly id: string
  /** A station has at most one of each type. */
  readonly buildingType: string
  /** At least 1. One building per slot. */
  readonly slotIndex: number
  /** 0 while under construction. An upgrade raises it only when it finishes. */
  readonly level: number
  /** `null` when idle. A building at level 0 always has one. */
  readonly upgrade: BuildingUpgrade | null
  /** An upgrade does not stop it: a cycle uses the level at its start. */
  readonly job: FactoryJob | null
}

/** In whole units, by resource key. A resource may have a row with an amount of zero. */
export type StationInventory = ReadonlyMap<string, Quantity>

/**
 * The part of a unit that has left the inventory and is not burned yet, in millionths, by resource
 * key (ADR-0007, section 6). No zero entry is stored, so equal states have equal maps.
 */
export type ConsumptionRemainders = ReadonlyMap<string, number>

/** A help crate of another player on its way to the station (ADR-0023). */
export interface IncomingCrate {
  /** The id of its help request. */
  readonly id: string
  readonly arriveAt: number
  /** `null` when the sender has deleted their account. */
  readonly senderName: string | null
  readonly cargo: ReadonlyMap<string, number>
}

/**
 * The station aggregate (ADR-0003): every value that a settle loads, simulates, changes and saves.
 * It is immutable, so the repository can compare the loaded and the new state and save only the
 * difference.
 */
export interface StationState {
  readonly id: string
  readonly playerId: string
  /** Where it is parked or its course starts: see `stationPositionAt` for where it is. */
  readonly position: Point
  /** `null` while it is parked. */
  readonly course: StationCourse | null
  /** The instant up to which the station is simulated. It never moves back. */
  readonly lastSimulatedAt: number
  /** In ascending slot order. */
  readonly buildings: readonly StationBuildingState[]
  /** In queue order. The first one starts at the instant the running job ends. */
  readonly waitingBuilds: readonly WaitingBuild[]
  readonly inventory: StationInventory
  /**
   * The trips that were not completed at the load, in any order. One that the simulation completes
   * stays here in phase `completed` until the save.
   */
  readonly tradeTrips: readonly TradeTrip[]
  /** In any order. One that arrives leaves the state. */
  readonly incomingCrates: readonly IncomingCrate[]
  /** Zero for a player who has no account. */
  readonly walletCredits: number
  /** It covers what the `outbound` trips will release. */
  readonly transitCredits: number
  /** The end of the paid VIP time, which may be past, or `null` without one (ADR-0016). */
  readonly vipUntil: number | null
  /** See {@link ConsumptionRemainders}. */
  readonly consumptionRemainders: ConsumptionRemainders
  /**
   * In ascending order of launch, then of id. An operation that completes stays here with its
   * `completedAt` until the save.
   */
  readonly miningOperations: readonly MiningOperation[]
  /**
   * In queue order. The first one whose asteroid has no rig of the station starts at the instant a
   * rig is free.
   */
  readonly waitingTrips: readonly WaitingTrip[]
  /**
   * The asteroids that this settle holds locked, since a launch, a recall or an arrival may move
   * their units (ADR-0010, ADR-0017), by id. `null` for one that no longer exists. Empty in a loaded state.
   */
  readonly asteroids: ReadonlyMap<string, LockedAsteroid | null>
  /**
   * The records of the conditions that the journal watches (`conditions.ts`), in ascending key
   * order.
   */
  readonly conditions: StationConditionRecords
}

/** From launch to return, a recalled rig included. */
export function stationRigsAway(state: StationState): number {
  let away = 0
  for (const operation of state.miningOperations) {
    if (isMiningOperationActive(operation)) {
      away += 1
    }
  }
  return away
}

/** Whether a rig of the station flies to the asteroid or mines there. One that flies home left it. */
export function hasRigAtAsteroid(state: StationState, asteroidId: string): boolean {
  return state.miningOperations.some(
    (operation) =>
      operation.asteroidId === asteroidId &&
      isMiningOperationActive(operation) &&
      operation.phase !== 'returning',
  )
}

export function withMiningOperation(state: StationState, operation: MiningOperation): StationState {
  const miningOperations = [...state.miningOperations, operation].sort(compareMiningOperations)
  return { ...state, miningOperations }
}

export function replaceMiningOperation(
  state: StationState,
  operation: MiningOperation,
): StationState {
  if (!state.miningOperations.some((existing) => existing.id === operation.id)) {
    throw invalidState(`the station has no mining operation ${operation.id}`)
  }
  return {
    ...state,
    miningOperations: state.miningOperations.map((existing) =>
      existing.id === operation.id ? operation : existing,
    ),
  }
}

function compareMiningOperations(left: MiningOperation, right: MiningOperation): number {
  if (left.startedAt !== right.startedAt) {
    return left.startedAt - right.startedAt
  }
  return left.id < right.id ? -1 : left.id > right.id ? 1 : 0
}

/** One job at a time (ADR-0005). */
export function isConstructionRunning(state: StationState): boolean {
  return state.buildings.some((building) => building.upgrade !== null)
}

export function stationBuildingStatus(building: StationBuildingState): BuildingStatus {
  if (building.upgrade === null) {
    return 'idle'
  }
  return building.level === 0 ? 'constructing' : 'upgrading'
}

/** A building under construction has level 0, so it meets no prerequisite yet. */
export function stationBuildingLevels(state: StationState): BuildingLevels {
  return new Map(state.buildings.map((building) => [building.buildingType, building.level]))
}

export function findStationBuilding(
  state: StationState,
  buildingType: string,
): StationBuildingState | undefined {
  return state.buildings.find((building) => building.buildingType === buildingType)
}

/** A building under construction gives none of its stats yet. */
export function findBuiltStationBuilding(
  state: StationState,
  buildingType: string,
): StationBuildingState | undefined {
  const building = findStationBuilding(state, buildingType)
  return building !== undefined && building.level >= 1 ? building : undefined
}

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

function assertCourse({ position, course }: StationState): void {
  const points = course === null ? [position] : [position, course.to]
  if (points.some(({ x, y }) => !Number.isFinite(x) || !Number.isFinite(y))) {
    throw invalidState('the position or the course of the station is not finite')
  }
  if (course === null) {
    return
  }
  if (!Number.isFinite(course.speedUnitsPerHour) || course.speedUnitsPerHour <= 0) {
    throw invalidState(`the course has a speed of ${course.speedUnitsPerHour}, not above 0`)
  }
  if (course.startedAt !== null) {
    assertInstant(course.startedAt, 'start of the course')
  }
}

function assertWaitingBuilds(state: StationState): void {
  if (state.waitingBuilds.length > 0 && !isConstructionRunning(state)) {
    throw invalidState('a construction waits although no job is running')
  }
  const newBuildings = state.waitingBuilds.filter((job) => job.level === 1)
  for (const job of newBuildings) {
    const reserved = [...state.buildings, ...newBuildings.filter((other) => other !== job)]
    if (
      reserved.some(
        (other) => other.slotIndex === job.slotIndex || other.buildingType === job.buildingType,
      )
    ) {
      throw invalidState(`the waiting construction ${job.id} has a slot or a type that is taken`)
    }
  }
}

function assertCredits(value: number, name: string): void {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw invalidState(`${name} must be a whole number of credits of at least 0, got ${value}`)
  }
}

const CARRIED_SIDES: Readonly<
  Record<TradeTrip['destination'], { sides: readonly string[]; destination: string }>
> = {
  hub: { sides: ['sale', 'purchase'], destination: 'a hub' },
  cycler: { sides: ['deliver'], destination: 'the cycler' },
  station: { sides: ['help'], destination: 'a station' },
}

function assertTradeTripLine(trip: TradeTrip, line: TradeTripLine): void {
  const where = `line ${line.resourceId} of trade trip ${trip.id}`
  const { sides, destination } = CARRIED_SIDES[trip.destination]
  if (!sides.includes(line.side)) {
    throw invalidState(
      `${where} has the side ${String(line.side)}, which a trip to ${destination} does not carry`,
    )
  }
  if (!Number.isSafeInteger(line.quantity) || line.quantity < 1) {
    throw invalidState(`${where} has ${line.quantity} units, not a whole number of at least 1`)
  }
  assertCredits(line.totalCredits, `the total of ${where}`)
  assertCredits(line.commissionCredits, `the commission of ${where}`)
  if (line.commissionCredits > line.totalCredits) {
    throw invalidState(`${where} has a commission above its total`)
  }
  if (line.side !== 'sale' && line.commissionCredits !== 0) {
    throw invalidState(`${where} is a ${line.side} with a commission`)
  }
  if (line.side === 'help' && line.totalCredits !== 0) {
    throw invalidState(`${where} is help that costs credits`)
  }
  if (isDeliveryTripLine(line) && line.contractId === '') {
    throw invalidState(`${where} names no contract`)
  }
}

/**
 * A trip to a hub or a station has two legs of one duration. The return leg of a delivery trip starts at its
 * meeting point and may differ.
 */
function assertTradeTripLegs(trip: TradeTrip): void {
  if (trip.arriveAt < trip.launchedAt) {
    throw invalidState(`trade trip ${trip.id} arrives before it leaves`)
  }
  if (!isDeliveryTrip(trip)) {
    if (trip.returnAt - trip.arriveAt !== trip.arriveAt - trip.launchedAt) {
      throw invalidState(`trade trip ${trip.id} does not have two legs of one duration`)
    }
    if (isHelpTrip(trip) && trip.helpRequestId === '') {
      throw invalidState(`help trip ${trip.id} names no request`)
    }
    assertMeetingPoint(trip)
    return
  }
  if (trip.returnAt < trip.arriveAt) {
    throw invalidState(`delivery trip ${trip.id} is home before it meets the cycler`)
  }
  if (trip.contractWeekId === '') {
    throw invalidState(`delivery trip ${trip.id} names no contract week`)
  }
  assertMeetingPoint(trip)
}

function assertMeetingPoint(trip: TradeTrip): void {
  if (
    trip.destination !== 'hub' &&
    (!Number.isFinite(trip.meetingPoint.x) || !Number.isFinite(trip.meetingPoint.y))
  ) {
    throw invalidState(`trade trip ${trip.id} has a meeting point that is not finite`)
  }
}

function assertIncomingCrates(crates: readonly IncomingCrate[]): void {
  for (const crate of crates) {
    assertInstant(crate.arriveAt, `arrival of help crate ${crate.id}`)
    for (const [resourceId, units] of crate.cargo) {
      if (!Number.isSafeInteger(units) || units < 1) {
        throw invalidState(
          `help crate ${crate.id} has ${units} units of ${resourceId}, not a whole number of at least 1`,
        )
      }
    }
  }
}

function assertTradeTrip(trip: TradeTrip, lastSimulatedAt: number): void {
  if (!(TRADE_TRIP_PHASES as readonly string[]).includes(trip.phase)) {
    throw invalidState(`trade trip ${trip.id} has the unknown phase ${String(trip.phase)}`)
  }
  assertInstant(trip.launchedAt, `launch of trade trip ${trip.id}`)
  assertInstant(trip.arriveAt, `arrival of trade trip ${trip.id}`)
  assertInstant(trip.returnAt, `return of trade trip ${trip.id}`)
  assertTradeTripLegs(trip)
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
  const contracts = new Set<string>()
  for (const line of trip.lines) {
    if (resources.has(line.resourceId)) {
      throw invalidState(`trade trip ${trip.id} has two lines of ${line.resourceId}`)
    }
    resources.add(line.resourceId)
    assertTradeTripLine(trip, line)
    if (isDeliveryTripLine(line)) {
      if (contracts.has(line.contractId)) {
        throw invalidState(`delivery trip ${trip.id} has two lines for contract ${line.contractId}`)
      }
      contracts.add(line.contractId)
    }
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
 * Checks the invariants of a station aggregate. The repository calls it on every state it loads and
 * saves, so a rule that breaks one fails before anything is written.
 */
export function assertStationState(state: StationState): void {
  assertInstant(state.lastSimulatedAt, 'lastSimulatedAt')
  assertCourse(state)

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

  assertWaitingBuilds(state)

  for (const [resourceKey, amount] of state.inventory) {
    if (!isQuantity(amount)) {
      throw invalidState(
        `inventory amount of ${resourceKey} must be a whole number of at least 0, got ${String(amount)}`,
      )
    }
  }

  for (const [resourceKey, remainder] of state.consumptionRemainders) {
    if (!Number.isSafeInteger(remainder) || remainder < 1 || remainder >= MILLIONTHS_PER_UNIT) {
      throw invalidState(
        `consumption remainder of ${resourceKey} must be a whole number of millionths from 1 to ${String(MILLIONTHS_PER_UNIT - 1)}, got ${String(remainder)}`,
      )
    }
    if (!state.inventory.has(resourceKey)) {
      throw invalidState(
        `consumption remainder of ${resourceKey} belongs to a resource the inventory has no row for`,
      )
    }
  }

  let previous: MiningOperation | null = null
  for (const operation of state.miningOperations) {
    assertMiningOperation(operation)
    if (previous !== null && compareMiningOperations(previous, operation) >= 0) {
      throw invalidState(
        `mining operations must be in ascending launch order with distinct ids, ${operation.id} follows ${previous.id}`,
      )
    }
    previous = operation
  }
  assertTradeTrips(state)
  assertIncomingCrates(state.incomingCrates)
  assertStationConditionRecords(state.conditions, state.lastSimulatedAt)
}
