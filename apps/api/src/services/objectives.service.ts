import type { ObjectivesResponse } from '@beltwork/contracts'
import { readObjectiveProgress } from '../application/objectives/objective-progress.js'
import { DrizzleObjectiveJournal } from '../infra/objective-journal.js'
import type { AppServices } from '../types/api.js'

/**
 * `GET /v1/objectives` for one player: the objectives of the guided first session (roadmap item
 * `P8-01`) from the game config, each with the instant its first journal entry was written, read
 * with the Drizzle read model of the journal.
 *
 * @param services Database and game config.
 * @param playerId The caller.
 * @returns The response body.
 */
export function getObjectivesForPlayer(
  services: Pick<AppServices, 'db' | 'catalog'>,
  playerId: string,
): Promise<ObjectivesResponse> {
  return readObjectiveProgress(
    {
      journal: new DrizzleObjectiveJournal(services.db),
      objectives: services.catalog.config.objectives.objectives,
    },
    playerId,
  )
}
