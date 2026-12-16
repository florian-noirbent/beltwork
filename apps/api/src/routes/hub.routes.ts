import { apiRoutes } from '@beltwork/contracts'
import type { FastifyInstance } from 'fastify'
import { registerContractRoute, type ContractRouteHandler } from '../http/contract-route.js'
import { requireSession } from '../http/session.js'
import { getHubMarketForPlayer, getHubPriceHistory } from '../services/hub.service.js'
import { quoteTradeForPlayer } from '../services/trade.service.js'
import type { AppServices, ResolvedAuthSession } from '../types/api.js'

const routes = apiRoutes.hub

/**
 * Registers the hub routes: `GET /v1/hubs`, `POST /v1/hubs/:hubId/quotes` and
 * `GET /v1/hubs/:hubId/commodities/:resource/history`.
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

  const handleCreateQuote: ContractRouteHandler<typeof routes.createQuote, ResolvedAuthSession> = (
    _request,
    _reply,
    { auth, params, body },
  ) => quoteTradeForPlayer(services, auth.playerId, params.hubId, body)

  const handleGetPriceHistory: ContractRouteHandler<
    typeof routes.getPriceHistory,
    ResolvedAuthSession
  > = (_request, _reply, { params, query }) =>
    getHubPriceHistory(services, params.hubId, params.resource, query.range)

  const session = requireSession(services)
  registerContractRoute(app, routes.listHubs, handleListHubs, session)
  registerContractRoute(app, routes.createQuote, handleCreateQuote, session)
  registerContractRoute(app, routes.getPriceHistory, handleGetPriceHistory, session)
}
