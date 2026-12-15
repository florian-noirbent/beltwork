import { apiRoutes } from '@beltwork/contracts'
import type { FastifyInstance } from 'fastify'
import { registerContractRoute, type ContractRouteHandler } from '../http/contract-route.js'
import { requireSession } from '../http/session.js'
import { getHubMarketForPlayer } from '../services/hub.service.js'
import type { AppServices, ResolvedAuthSession } from '../types/api.js'

const routes = apiRoutes.hub

/**
 * Registers the hub routes: `GET /v1/hubs`.
 *
 * @param app Fastify instance.
 * @param services Services the handlers use.
 */
export function registerHubRoutes(app: FastifyInstance, services: AppServices): void {
  const handleListHubs: ContractRouteHandler<typeof routes.listHubs, ResolvedAuthSession> = (
    _request,
    _reply,
    { auth },
  ) => getHubMarketForPlayer(services, auth.playerId)

  registerContractRoute(app, routes.listHubs, handleListHubs, requireSession(services))
}
