import { apiRoutes, type ObjectivesResponse } from '@beltwork/contracts'
import { callRoute } from '../../api/contractClient'

/**
 * Loads the objectives of the guided first session with the player's progress
 * (`GET /v1/objectives`). The response is parsed with the route contract (see
 * `api/contractClient.ts` for the errors this throws).
 *
 * @returns Every objective, in the order the shell suggests them.
 */
export function fetchObjectives(): Promise<ObjectivesResponse> {
  return callRoute(apiRoutes.objective.listObjectives)
}
