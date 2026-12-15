import type { StationJournalEntry } from '../journal.js'
import type { StationBuildingState, StationState } from '../state.js'
import type { StationTerm } from '../term.js'

/**
 * Upgrade completion: a building with a running construction or upgrade (its `upgrade` timer)
 * reaches its next level at the timer's `finishAt`, and the timer ends. Each completion writes a
 * journal entry dated at `finishAt`, also when the station is settled later: a building under
 * construction goes from level 0 to level 1 with a `building_construction_completed` entry, and a
 * built building goes up one level with a `building_upgrade_completed` entry.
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
    const journal: StationJournalEntry[] = []
    const buildings = state.buildings.map((building): StationBuildingState => {
      if (building.upgrade === null || building.upgrade.finishAt > at) {
        return building
      }
      const level = building.level + 1
      const completed = {
        occurredAt: building.upgrade.finishAt,
        buildingId: building.id,
        buildingType: building.buildingType,
      }
      journal.push(
        building.level === 0
          ? { kind: 'building_construction_completed', ...completed }
          : { kind: 'building_upgrade_completed', ...completed, level },
      )
      return { ...building, level, upgrade: null }
    })
    return journal.length === 0 ? { state, journal } : { state: { ...state, buildings }, journal }
  },
}
