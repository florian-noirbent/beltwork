import type { ObjectivesResponse } from '@beltwork/contracts'
import { readObjectiveProgress } from '../application/objectives/objective-progress.js'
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
