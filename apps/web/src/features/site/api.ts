import { apiRoutes, type ContactRequest } from '@beltwork/contracts'
import { callRoute } from '../../api/contractClient'

export async function sendContactMessage(message: ContactRequest): Promise<void> {
  await callRoute(apiRoutes.site.sendContactMessage, { body: message })
}
