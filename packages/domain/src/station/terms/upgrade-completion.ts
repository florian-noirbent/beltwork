import type { BuildingUpgradeCompletedEntry } from '../journal.js'
import type { StationBuildingState, StationState } from '../state.js'
import type { StationTerm } from '../term.js'

/**
 * Upgrade completion: a building with a running upgrade reaches its next level at the upgrade's
 * `finishAt`, and its upgrade ends. Each completion writes a `building_upgrade_completed` journal
 * entry dated at `finishAt`, also when the station is settled later.
 *
 * A building under construction completes the same way, from level 0 to level 1, with the same
 * journal entry. No command starts a construction yet: roadmap item `P2-03` does, and gives the
 * completed construction its own journal entry.
 */
export const upgradeCompletionTerm: StationTerm = {
  name: 'upgrade_completion',
  step: 'level_changes',

  nextChangeAt(state: StationState): number | null {
    let earliest: number | null = null
    for (const building of state.buildings) {
      if (
        building.upgrade !== null &&
        (earliest === null || building.upgrade.finishAt < earliest)
      ) {
        earliest = building.upgrade.finishAt
      }
    }
    return earliest
  },

  applyAt(state: StationState, at: number) {
    const journal: BuildingUpgradeCompletedEntry[] = []
    const buildings = state.buildings.map((building): StationBuildingState => {
      if (building.upgrade === null || building.upgrade.finishAt > at) {
        return building
      }
      const level = building.level + 1
      journal.push({
        kind: 'building_upgrade_completed',
        occurredAt: building.upgrade.finishAt,
        buildingId: building.id,
        buildingType: building.buildingType,
        level,
      })
      return { ...building, level, upgrade: null }
    })
    return journal.length === 0 ? { state, journal } : { state: { ...state, buildings }, journal }
  },
}
