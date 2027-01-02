import { t } from '@lingui/core/macro'
import type { Objective, ObjectivesResponse } from '@beltwork/contracts'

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

export type StationGuide = ObjectivesSummary & {
  readonly title: string
}

/**
 * The list that guides the player now: the first session, then the steps to the contracts. `null`
 * once contracts are open. The last step opens them, so a step before it that the player never did,
 * such as making parts that a hub also sells, does not keep the list.
 */
export function currentGuide(response: ObjectivesResponse): StationGuide | null {
  const firstSession = summarizeObjectives(response.objectives)
  if (firstSession.next !== null) {
    return { title: t`First session`, ...firstSession }
  }
  const lastStep = response.contract_steps.at(-1)
  if (lastStep === undefined || isObjectiveDone(lastStep)) {
    return null
  }
  return { title: t`Unlock contracts`, ...summarizeObjectives(response.contract_steps) }
}
