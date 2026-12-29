import { plannedBuildings } from '../construction-queue.js'
import type { StationState } from '../state.js'

type MoveResult =
  | { readonly ok: true; readonly state: StationState }
  | { readonly ok: false; readonly refusal: { readonly code: 'building_not_found' } }

/**
 * Moves a building to a slot. Whatever holds the slot, a building or a waiting construction, takes
 * the slot that the building leaves. Nothing else changes: jobs, timers and the queue go on.
 */
export function moveStationBuilding(
  state: StationState,
  buildingId: string,
  /** At least 1. The caller checks the station's range. */
  slotIndex: number,
): MoveResult {
  const building = state.buildings.find((existing) => existing.id === buildingId)
  if (building === undefined) {
    return { ok: false, refusal: { code: 'building_not_found' } }
  }
  if (building.slotIndex === slotIndex) {
    return { ok: true, state }
  }

  const slots = new Map([[buildingId, slotIndex]])
  const holder = plannedBuildings(state).find((planned) => planned.slotIndex === slotIndex)
  if (holder !== undefined) {
    slots.set(holder.id, building.slotIndex)
  }
  const placed = <Item extends { readonly slotIndex: number }>(item: Item, id: string): Item => {
    const slot = slots.get(id)
    return slot === undefined ? item : { ...item, slotIndex: slot }
  }
  return {
    ok: true,
    state: {
      ...state,
      buildings: state.buildings
        .map((existing) => placed(existing, existing.id))
        .sort((left, right) => left.slotIndex - right.slotIndex),
      waitingBuilds: state.waitingBuilds.map((job) => placed(job, job.buildingId)),
    },
  }
}
