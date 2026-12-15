import { constructionCost, type ResourceQuantities } from '../../construction/level-cost.js'
import { DomainError } from '../../errors.js'
import { stationBuildingStatus, type StationBuildingState, type StationState } from '../state.js'
import type { BuildingConstruction } from './build.js'
import { refundCost } from './cost.js'

/**
 * Why a cancel is refused. The codes are the error codes
 * `PATCH /v1/station/buildings/:buildingId` answers with for `{ "action": "cancel" }`.
 *
 * - `building_not_found`: the station has no building with this id.
 * - `construction_not_running`: the building runs neither a construction nor an upgrade. This is
 *   also the answer for a job that finished by the settle instant: the simulation step of the
 *   settle has completed it, so there is nothing left to cancel.
 */
export type CancelRefusal =
  { readonly code: 'building_not_found' } | { readonly code: 'construction_not_running' }

/** A cancel, or why it is refused. */
export type CancelResult =
  | {
      readonly ok: true
      /** The station without the job and with the refund added to its inventory. */
      readonly state: StationState
      /**
       * What was cancelled: `construction` removed the building at level 0 and freed its slot,
       * `upgrade` left the building at its level with no running job.
       */
      readonly cancelled: 'construction' | 'upgrade'
      /** The level the cancelled job would have reached: 1 for a construction. */
      readonly level: number
      /** The resources given back, the cost of that level. */
      readonly refund: ResourceQuantities
    }
  | { readonly ok: false; readonly refusal: CancelRefusal }

/**
 * The cancel command (`PATCH /v1/station/buildings/:buildingId` with `{ "action": "cancel" }`,
 * ADR-0005): stops the running construction or upgrade of a building and gives its full cost back.
 *
 * - A construction (a building at level 0) is cancelled by removing the building, so its slot is
 *   free and its type may be built again.
 * - An upgrade is cancelled by ending its timer. The building keeps its level and its factory job,
 *   if it has one, which an upgrade never stopped.
 *
 * The refund is `constructionCost(definition, level)` for the level the job would have reached,
 * computed with the same function and the same config as the debit of the build or upgrade
 * command, so it equals that debit as long as the config's cost of that level did not change
 * between the two commands. It is added in full whatever the station's storage use (ADR-0007,
 * section 8). Freeing the construction queue (D4) and adding resources may let a blocked factory
 * job start: the settle runs the start pass after every command (ADR-0006, section 6). Credits are
 * never part of a cost (decision D8), so a refund holds none either.
 *
 * @example
 * // A station whose storage (level 1) upgrades to level 2, which took 78 metals and 39 carbon
 * // materials, and which holds 22 metals and 11 carbon materials.
 * cancelStationConstruction(station, 90_000, 'b-storage', definitions)
 * // { ok: true, cancelled: 'upgrade', level: 2, refund: { metals: 78, carbon_materials: 39 },
 * //   state: { buildings: [{ level: 1, upgrade: null, ... }],
 * //            inventory: Map { metals => 100, carbon_materials => 50 }, ... } }
 *
 * @param state The station, settled to `at`. It is not changed.
 * @param at The settle instant, in whole milliseconds since the Unix epoch.
 * @param buildingId Id of the building whose job to cancel.
 * @param definitions The cost curve of each building type, by building id.
 * @returns The new state without the job and with the refund, or the refusal.
 * @throws DomainError `invalid_station_state` when the building's job finishes at or before `at`,
 *   which the settle has completed, so the state was not settled to `at`; or when `definitions`
 *   has no entry for the building's type. Both are bugs.
 */
export function cancelStationConstruction(
  state: StationState,
  at: number,
  buildingId: string,
  definitions: ReadonlyMap<string, BuildingConstruction>,
): CancelResult {
  const building = state.buildings.find((existing) => existing.id === buildingId)
  if (building === undefined) {
    return { ok: false, refusal: { code: 'building_not_found' } }
  }
  if (building.upgrade === null) {
    return { ok: false, refusal: { code: 'construction_not_running' } }
  }
  if (building.upgrade.finishAt <= at) {
    throw new DomainError(
      'invalid_station_state',
      `the job of building ${building.id} finished at ${building.upgrade.finishAt}, not after the settle instant ${at}`,
    )
  }

  const definition = definitions.get(building.buildingType)
  if (definition === undefined) {
    throw new DomainError(
      'invalid_station_state',
      `building ${building.id} has the type ${building.buildingType}, which has no definition`,
    )
  }
  const level = building.level + 1
  const refund = constructionCost(definition, level)
  const inventory = refundCost(state.inventory, refund)

  if (stationBuildingStatus(building) === 'constructing') {
    return {
      ok: true,
      cancelled: 'construction',
      level,
      refund,
      state: {
        ...state,
        buildings: state.buildings.filter((existing) => existing.id !== buildingId),
        inventory,
      },
    }
  }

  const stopped: StationBuildingState = { ...building, upgrade: null }
  return {
    ok: true,
    cancelled: 'upgrade',
    level,
    refund,
    state: {
      ...state,
      buildings: state.buildings.map((existing) =>
        existing.id === buildingId ? stopped : existing,
      ),
      inventory,
    },
  }
}
