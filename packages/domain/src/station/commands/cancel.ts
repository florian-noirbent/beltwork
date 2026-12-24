import { constructionCost, type ResourceQuantities } from '../../construction/level-cost.js'
import { DomainError } from '../../errors.js'
import { stationBuildingStatus, type StationBuildingState, type StationState } from '../state.js'
import type { BuildingConstruction } from './build.js'
import { refundCost } from './cost.js'

/** `construction_not_running` is also the answer for a job that finished by the settle instant. */
type CancelRefusal =
  { readonly code: 'building_not_found' } | { readonly code: 'construction_not_running' }

type CancelResult =
  | {
      readonly ok: true
      readonly state: StationState
      /**
       * Cancelling a construction removes the building. Cancelling an upgrade keeps it at its
       * level.
       */
      readonly cancelled: 'construction' | 'upgrade'
      readonly level: number
      readonly refund: ResourceQuantities
    }
  | { readonly ok: false; readonly refusal: CancelRefusal }

/**
 * Stops the running construction or upgrade and gives its full cost back (ADR-0005), whatever the
 * storage use. The refund is computed from the current config, so it differs from the debit if the
 * cost changed in between.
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
