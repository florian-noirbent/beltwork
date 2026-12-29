import type { ObjectivesResponse } from '@beltwork/contracts'
import {
  journalEntryMatchOfGoal,
  readObjectiveProgress,
} from '../application/objectives/objective-progress.js'
import { DrizzleObjectiveJournal } from '../infra/objective-journal.js'
import type { AppServices } from '../types/api.js'

export function getObjectivesForPlayer(
  services: Pick<AppServices, 'db' | 'catalog'>,
  playerId: string,
): Promise<ObjectivesResponse> {
  return readObjectiveProgress(
    {
      journal: new DrizzleObjectiveJournal(services.db),
      objectives: services.catalog.config.objectives.objectives,
      contractSteps: services.catalog.config.objectives.contract_steps,
    },
    playerId,
  )
}

/** Which of the objectives of `objectives.json` the player has completed. */
export async function readReachedObjectiveIds(
  services: Pick<AppServices, 'db' | 'catalog'>,
  playerId: string,
  objectiveIds: readonly string[],
): Promise<ReadonlySet<string>> {
  const { objectives } = services.catalog.config.objectives
  const matches = objectiveIds.map((id) => {
    const objective = objectives.find((candidate) => candidate.id === id)
    if (objective === undefined) {
      throw new Error(`unknown objective ${id}`)
    }
    return journalEntryMatchOfGoal(objective.goal)
  })
  const reachedAt = await new DrizzleObjectiveJournal(services.db).firstMatchedAt(playerId, matches)
  return new Set(objectiveIds.filter((_id, index) => reachedAt[index] !== null))
}
