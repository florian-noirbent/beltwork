import type { Objective } from '@beltwork/contracts'

export type ObjectivesSummary = {
  readonly objectives: readonly Objective[]
  readonly doneCount: number
  /** The first of the list that is not done, or `null` once every objective is done. */
  readonly next: Objective | null
}

export function isObjectiveDone(objective: Objective): boolean {
  return objective.completed_at !== null
}

/** The list is a guide, not a gate: an objective done out of order counts. */
export function summarizeObjectives(objectives: readonly Objective[]): ObjectivesSummary {
  return {
    objectives,
    doneCount: objectives.filter(isObjectiveDone).length,
    next: objectives.find((objective) => !isObjectiveDone(objective)) ?? null,
  }
}
