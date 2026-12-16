import type { Objective } from '@beltwork/contracts'

/** What the shell shows of the guided first session. */
export type ObjectivesSummary = {
  /** Every objective, in the order of the config. */
  readonly objectives: readonly Objective[]
  /** Objectives with a `completed_at`. */
  readonly doneCount: number
  /**
   * The objective the shell suggests next: the first of the list that is not done, whatever the
   * player did after it, or `null` once every objective is done.
   */
  readonly next: Objective | null
}

/**
 * Whether an objective is done: its journal entry exists.
 *
 * @param objective An objective of the response.
 * @returns `true` when it has a `completed_at`.
 */
export function isObjectiveDone(objective: Objective): boolean {
  return objective.completed_at !== null
}

/**
 * Sums up the objectives for the shell. The list is a guide, not a gate: an objective done out of
 * order counts, and the next one is the first that is not done.
 *
 * @param objectives The objectives of `GET /v1/objectives`.
 * @returns The count of done objectives and the next one.
 */
export function summarizeObjectives(objectives: readonly Objective[]): ObjectivesSummary {
  return {
    objectives,
    doneCount: objectives.filter(isObjectiveDone).length,
    next: objectives.find((objective) => !isObjectiveDone(objective)) ?? null,
  }
}
