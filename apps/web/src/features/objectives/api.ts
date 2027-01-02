import { apiRoutes, type Objective, type ObjectivesResponse } from '@beltwork/contracts'
import { callRoute } from '../../api/contractClient'
import { gameText } from '../../i18n/gameText'

export async function fetchObjectives(): Promise<ObjectivesResponse> {
  const response = await callRoute(apiRoutes.objective.listObjectives)
  return {
    ...response,
    objectives: response.objectives.map(inPageLanguage),
    contract_steps: response.contract_steps.map(inPageLanguage),
  }
}

function inPageLanguage(objective: Objective): Objective {
  return { ...objective, title: gameText(objective.title), hint: gameText(objective.hint) }
}
