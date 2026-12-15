import {
  constructionBlockers,
  type ConstructionBlocker,
  type ConstructionGate,
} from '../../construction/blockers.js'
import {
  constructionCost,
  constructionDurationMs,
  type ConstructionCurve,
  type ResourceQuantities,
} from '../../construction/level-cost.js'
import { DomainError } from '../../errors.js'
import {
  stationBuildingLevels,
  stationBuildingStatus,
  type StationBuildingState,
  type StationState,
} from '../state.js'
import { debitCost, resourceShortfall } from './cost.js'

/**
 * The fields of a `buildings.json` entry that the build command reads: the level cap and
 * prerequisites (`constructionBlockers`) and the cost and time curve (`constructionCost`,
 * `constructionDurationMs`).
 */
export type BuildingConstruction = ConstructionGate & ConstructionCurve

/** What the player asks to build, with the definition of its type. */
export interface BuildOrder {
  /** Id of the new building. The caller generates it. */
  readonly id: string
  /** Building id in `buildings.json`, such as `refinery`. */
  readonly buildingType: string
  /** Slot to build in, a whole number of at least 1. The caller checks the station's range. */
  readonly slotIndex: number
  /** The building's cap, prerequisites, cost and time. */
  readonly definition: BuildingConstruction
}

/**
 * Why a build is refused. The codes are the error codes `POST /v1/station/buildings` answers with.
 *
 * - `building_type_already_exists`: the station has a building of this type, built or not.
 * - `slot_occupied`: another building stands in the slot.
 * - `prerequisite_not_met`: the first unmet prerequisite, in config order.
 * - `construction_queue_full`: the station already runs a construction or an upgrade (D4).
 * - `insufficient_resources`: the station holds less than the cost of level 1, with the units
 *   missing of each resource it lacks.
 */
export type BuildRefusal =
  | { readonly code: 'building_type_already_exists' }
  | { readonly code: 'slot_occupied' }
  | Extract<ConstructionBlocker, { code: 'prerequisite_not_met' | 'construction_queue_full' }>
  | { readonly code: 'insufficient_resources'; readonly missing: ResourceQuantities }

/** A build, or why it is refused. */
export type BuildResult =
  | {
      readonly ok: true
      /** The station with the new building and the cost taken from its inventory. */
      readonly state: StationState
      /** The new building, at level 0 with its running construction. */
      readonly building: StationBuildingState
      /** The resources taken, the cost of level 1. */
      readonly cost: ResourceQuantities
    }
  | { readonly ok: false; readonly refusal: BuildRefusal }

/**
 * The build command (`POST /v1/station/buildings`, ADR-0005): starts the construction of a new
 * building in an empty slot. The building is added at level 0 with a construction that starts at
 * `at` and finishes `constructionDurationMs(definition, 1)` later, kept in its `upgrade` timer, and
 * the cost of level 1 (`constructionCost`) leaves the inventory at once. The upgrade completion
 * term raises it to level 1 at the finish, with a `building_construction_completed` journal entry.
 *
 * The checks, in this order: the station has no building of the type
 * (`building_type_already_exists`) and none in the slot (`slot_occupied`); the station meets every
 * prerequisite and its construction queue has a free slot, in the order of `constructionBlockers`
 * (`prerequisite_not_met`, then `construction_queue_full`); and it holds the cost
 * (`insufficient_resources`). Credits are never part of the cost (decision D8).
 *
 * @example
 * // A station with 100 metals, 50 conductors and 30 carbon materials and no running job.
 * buildStationBuilding(station, 60_000, {
 *   id: 'b-reactor', buildingType: 'fusion_reactor', slotIndex: 1, definition: fusionReactor,
 * })
 * // { ok: true, cost: { metals: 80, conductors: 30, carbon_materials: 20 },
 * //   building: { level: 0, upgrade: { startedAt: 60_000, finishAt: 240_000 }, ... }, state }
 *
 * @param state The station, settled to `at`. It is not changed.
 * @param at The settle instant, in whole milliseconds since the Unix epoch.
 * @param order The building to add and its definition.
 * @returns The new state with the building and the debit, or the first refusal.
 * @throws DomainError `invalid_level` when the definition's `max_level` is below 1, which the
 *   config schema refuses, and `invalid_prerequisite` for a malformed prerequisite.
 */
export function buildStationBuilding(
  state: StationState,
  at: number,
  order: BuildOrder,
): BuildResult {
  if (state.buildings.some((existing) => existing.buildingType === order.buildingType)) {
    return { ok: false, refusal: { code: 'building_type_already_exists' } }
  }
  if (state.buildings.some((existing) => existing.slotIndex === order.slotIndex)) {
    return { ok: false, refusal: { code: 'slot_occupied' } }
  }

  const [blocker] = constructionBlockers(order.definition, 1, {
    levels: stationBuildingLevels(state),
    statuses: state.buildings.map(stationBuildingStatus),
  })
  if (blocker !== undefined) {
    if (blocker.code === 'max_level_reached') {
      throw new DomainError(
        'invalid_level',
        `${order.buildingType} has max_level ${blocker.maxLevel}, so level 1 cannot be built`,
      )
    }
    if (blocker.code === 'life_support_level_too_low') {
      // The build passes no factory gate: the gate caps upgrades, and level 1 of a factory needs
      // life support through its prerequisites (roadmap item `P4-05`).
      throw new DomainError(
        'invalid_level',
        `the life support gate does not apply to a build of ${order.buildingType}`,
      )
    }
    return { ok: false, refusal: blocker }
  }

  const cost = constructionCost(order.definition, 1)
  const missing = resourceShortfall(state.inventory, cost)
  if (Object.keys(missing).length > 0) {
    return { ok: false, refusal: { code: 'insufficient_resources', missing } }
  }

  const building: StationBuildingState = {
    id: order.id,
    buildingType: order.buildingType,
    slotIndex: order.slotIndex,
    level: 0,
    upgrade: { startedAt: at, finishAt: at + constructionDurationMs(order.definition, 1) },
    job: null,
  }
  return {
    ok: true,
    building,
    cost,
    state: {
      ...state,
      buildings: [...state.buildings, building].sort((a, b) => a.slotIndex - b.slotIndex),
      inventory: debitCost(state.inventory, cost),
    },
  }
}
