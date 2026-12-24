import type { StationJournalEntry } from '../journal.js'
import type { StationBuildingState, StationState } from '../state.js'
import type { StationTerm } from '../term.js'

/**
 * A building reaches its next level at the `finishAt` of its construction or upgrade, which also
 * dates the journal entry.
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
