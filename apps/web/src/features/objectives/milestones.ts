import type { Objective, ObjectivesResponse } from '@beltwork/contracts'
import { currentGuide, isObjectiveDone, type StationGuide } from './objectivesModel'

/** What the player reached since the game last told them about it. */
export type Milestone =
  | {
      kind: 'goals'
      /** At least one, in the order of the list. */
      goals: readonly Objective[]
      /** The list they belong to, as it stands now. */
      guide: StationGuide
    }
  /** `nextGuide` is the list that takes the place of the first session, if any. */
  | { kind: 'session'; goals: readonly Objective[]; nextGuide: StationGuide | null }
  | { kind: 'contracts' }

export function doneObjectiveIds(response: ObjectivesResponse): string[] {
  return [...response.objectives, ...response.contract_steps]
    .filter(isObjectiveDone)
    .map(({ id }) => id)
}

/**
 * One milestone for all the goals that were reached together. A step to the contracts that is done
 * during the first session counts, but the player is not told: its list does not show yet.
 */
export function reachedMilestones(
  seenIds: ReadonlySet<string>,
  response: ObjectivesResponse,
): Milestone[] {
  const isNew = (objective: Objective) => isObjectiveDone(objective) && !seenIds.has(objective.id)
  const guide = currentGuide(response)
  const isSessionDone = response.objectives.every(isObjectiveDone)
  const newGoals = response.objectives.filter(isNew)
  const newSteps = response.contract_steps.filter(isNew)

  const milestones: Milestone[] = []
  if (newGoals.length > 0) {
    milestones.push(
      isSessionDone || guide === null
        ? { kind: 'session', goals: response.objectives, nextGuide: guide }
        : { kind: 'goals', goals: newGoals, guide },
    )
  }
  const lastStep = response.contract_steps.at(-1)
  if (lastStep !== undefined && isNew(lastStep)) {
    milestones.push({ kind: 'contracts' })
  } else if (isSessionDone && newGoals.length === 0 && newSteps.length > 0 && guide !== null) {
    milestones.push({ kind: 'goals', goals: newSteps, guide })
  }
  return milestones
}
