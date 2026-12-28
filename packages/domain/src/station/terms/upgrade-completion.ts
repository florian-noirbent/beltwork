import { startNextConstruction } from '../construction-queue.js'
import type { StationJournalEntry } from '../journal.js'
import type { StationRules } from '../rules.js'
import type { StationBuildingState, StationState } from '../state.js'
import type { StationSimulation, StationTerm } from '../term.js'

function earliestFinish(state: StationState): number | null {
  let earliest: number | null = null
  for (const { upgrade } of state.buildings) {
    if (upgrade !== null && (earliest === null || upgrade.finishAt < earliest)) {
      earliest = upgrade.finishAt
    }
  }
  return earliest
}

function completeJobs(state: StationState, finishAt: number): StationSimulation {
  const journal: StationJournalEntry[] = []
  const buildings = state.buildings.map((building): StationBuildingState => {
    if (building.upgrade?.finishAt !== finishAt) {
      return building
    }
    const level = building.level + 1
    const completed = {
      occurredAt: finishAt,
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
  return { state: { ...state, buildings }, journal }
}

/**
 * A building reaches its next level at the `finishAt` of its construction or upgrade, which also
 * dates the journal entry. The next job of the queue starts at that same instant.
 */
export const upgradeCompletionTerm: StationTerm = {
  name: 'upgrade_completion',
  step: 'level_changes',

  nextChangeAt(state: StationState): number | null {
    return earliestFinish(state)
  },

  applyAt(state: StationState, at: number, rules: StationRules): StationSimulation {
    const journal: StationJournalEntry[] = []
    let current = state
    for (
      let finishAt = earliestFinish(current);
      finishAt !== null && finishAt <= at;
      finishAt = earliestFinish(current)
    ) {
      const completed = completeJobs(current, finishAt)
      journal.push(...completed.journal)
      current = startNextConstruction(completed.state, finishAt, rules)
    }
    return { state: current, journal }
  },
}
