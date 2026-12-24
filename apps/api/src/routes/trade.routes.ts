import { apiRoutes } from '@beltwork/contracts'
import type { FastifyInstance } from 'fastify'
import { registerContractRoute, type ContractRouteHandler } from '../http/contract-route.js'
import { requireSession } from '../http/session.js'
import { commitTradeTrip, listTradeTrips } from '../services/trade.service.js'
import type { AppServices, ResolvedAuthSession } from '../types/api.js'

const routes = apiRoutes.trade

/**
 * The trips to hubs and to the cycler. The quotes are in `hub.routes.ts` and `contract.routes.ts`.
 */
export function registerTradeRoutes(app: FastifyInstance, services: AppServices): void {
  const handleCommitTrip: ContractRouteHandler<typeof routes.commitTrip, ResolvedAuthSession> = (
    _request,
    _reply,
    { auth, body, idempotency },
  ) => commitTradeTrip(services, auth.playerId, body, idempotency)

  const handleListTrips: ContractRouteHandler<typeof routes.listTrips, ResolvedAuthSession> = (
    _request,
    _reply,
    { auth },
  ) => listTradeTrips(services, auth.playerId)

  const session = requireSession(services)
  registerContractRoute(app, routes.commitTrip, handleCommitTrip, session)
  registerContractRoute(app, routes.listTrips, handleListTrips, session)
}
