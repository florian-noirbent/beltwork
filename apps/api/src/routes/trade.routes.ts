import { apiRoutes } from '@beltwork/contracts'
import type { FastifyInstance } from 'fastify'
import { registerContractRoute, type ContractRouteHandler } from '../http/contract-route.js'
import { requireSession } from '../http/session.js'
import { commitTradeTrip, listTradeTrips } from '../services/trade.service.js'
import type { AppServices, ResolvedAuthSession } from '../types/api.js'

const routes = apiRoutes.trade

/**
 * Registers the trade routes: `POST /v1/trade/trips`, which commits a trip to a hub or a delivery
 * trip to the week's cycler, and `GET /v1/trade/trips`, which lists both. The quote of a hub is a
 * hub route (`hub.routes.ts`), and the quote of a delivery a contract route (`contract.routes.ts`).
 *
 * @param app Fastify instance.
 * @param services Services the handlers use.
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
