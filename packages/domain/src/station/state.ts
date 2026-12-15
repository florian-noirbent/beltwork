import type { BuildingLevels } from '../construction/prerequisites.js'
import type { BuildingStatus } from '../construction/queue.js'
import { DomainError } from '../errors.js'
import type { Point } from '../geometry/point.js'
import { isQuantity, type Quantity } from '../quantity.js'
import { assertFactoryJob, type FactoryJob } from './factory.js'

/**
 * An upgrade in progress. The building reaches the next level at `finishAt`. Instants are whole
 * milliseconds since the Unix epoch, and `startedAt < finishAt`.
 */
export interface BuildingUpgrade {
  /** Instant the upgrade was ordered. */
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
  /** Built level, a whole number of at least 1. An upgrade does not raise it until it finishes. */
  readonly level: number
  /** The running upgrade, or `null` when the building is idle. */
  readonly upgrade: BuildingUpgrade | null
  /**
   * The building's factory job (ADR-0006), or `null`. Only a building that runs blueprints has one,
   * and at most one. An upgrade does not stop it: its cycles use the level at their start.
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
 * upgrades of its buildings and the cycles of its factory jobs.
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
}

/**
 * What a building is doing, as the construction rules see it. A building of the aggregate is
 * never `constructing` yet: construction is instant until roadmap item `P2-03` gives it a time.
 *
 * @param building A building of a station.
 * @returns `upgrading` while an upgrade runs, `idle` otherwise.
 */
export function stationBuildingStatus(
  building: StationBuildingState,
): Extract<BuildingStatus, 'idle' | 'upgrading'> {
  return building.upgrade === null ? 'idle' : 'upgrading'
}

/**
 * Built level of each building of a station, in the form the construction rules read
 * (`constructionBlockers`, `unmetPrerequisites`).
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
  if (!Number.isInteger(building.level) || building.level < 1) {
    throw invalidState(
      `building ${building.id} has level ${building.level}, not a whole number of at least 1`,
    )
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

/**
 * Checks the invariants of a station aggregate. The repository calls it on every state it loads
 * and on every state it is asked to save, so a rule that breaks one fails before anything is
 * written.
 *
 * The invariants: `lastSimulatedAt` and the upgrade instants are whole milliseconds; every
 * upgrade finishes after it starts; buildings are in strictly ascending slot order (so no two
 * share a slot), have distinct ids and distinct types, sit in a slot of at least 1 and have a
 * whole level of at least 1; every inventory amount is a `Quantity`, a whole number of at least
 * zero within the safe integer range; every factory job meets the invariants of
 * `assertFactoryJob` (whole counts, a batch target not passed, remainders from 0 to 999, a running
 * cycle of whole milliseconds, a known blocked reason, and no `pending` job).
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
}
