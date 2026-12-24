import { apiRoutes, type ObjectivesResponse } from '@beltwork/contracts'
import { callRoute } from '../../api/contractClient'

export function fetchObjectives(): Promise<ObjectivesResponse> {
  return callRoute(apiRoutes.objective.listObjectives)
}
