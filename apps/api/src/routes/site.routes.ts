import { apiRoutes } from '@beltwork/contracts'
import type { FastifyInstance, FastifyRequest } from 'fastify'
import { registerContractRoute } from '../http/contract-route.js'
import { resolveAuth } from '../services/auth.service.js'
import { readSite, requestWithdrawal, sendContactMessage } from '../services/site.service.js'
import type { AppServices } from '../types/api.js'

const routes = apiRoutes.site

/** Open to every visitor. A session only tells the publisher which player wrote. */
export function registerSiteRoutes(app: FastifyInstance, services: AppServices): void {
  const playerIdOf = async (request: FastifyRequest): Promise<string | null> =>
    (await resolveAuth(services, request))?.playerId ?? null

  registerContractRoute(app, routes.getSite, () => readSite(services))

  registerContractRoute(app, routes.sendContactMessage, async (request, _reply, { body }) => {
    await sendContactMessage(services, body, await playerIdOf(request))
    return { ok: true }
  })

  registerContractRoute(app, routes.requestWithdrawal, async (request, _reply, { body }) => {
    await requestWithdrawal(services, body, await playerIdOf(request))
    return { ok: true }
  })
}
