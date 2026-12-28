import { apiRoutes, type ContactRequest, type WithdrawalRequest } from '@beltwork/contracts'
import { callRoute } from '../../api/contractClient'

export async function sendContactMessage(message: ContactRequest): Promise<void> {
  await callRoute(apiRoutes.site.sendContactMessage, { body: message })
}

export async function requestWithdrawal(request: WithdrawalRequest): Promise<void> {
  await callRoute(apiRoutes.site.requestWithdrawal, { body: request })
}
