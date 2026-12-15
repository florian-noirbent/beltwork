import { apiRoutes } from '@beltwork/contracts'
import type { FastifyInstance } from 'fastify'
import { registerContractRoute, type ContractRouteHandler } from '../http/contract-route.js'
import { requireSession } from '../http/session.js'
import {
  startProductionForPlayer,
  stopProductionForPlayer,
} from '../services/production.service.js'
import type { AppServices, ResolvedAuthSession } from '../types/api.js'

const routes = apiRoutes.production

/**
 * Registers the production commands of a factory building (ADR-0006, section 7): `PUT` starts a
 * job and `DELETE` stops it, both on `/v1/station/buildings/:buildingId/production`.
 *
 * @param app Fastify instance.
 * @param services Services the handlers use.
 */
export function registerProductionRoutes(app: FastifyInstance, services: AppServices): void {
  const handleStartProduction: ContractRouteHandler<
    typeof routes.startProduction,
    ResolvedAuthSession
  > = (_request, _reply, { auth, params, body, idempotency }) =>
    startProductionForPlayer(
      services,
      auth.playerId,
      params.buildingId,
      {
        blueprintId: body.blueprint_id,
        targetCycles: body.mode === 'batch' ? body.batch_count : null,
      },
      idempotency,
    )

  const handleStopProduction: ContractRouteHandler<
    typeof routes.stopProduction,
    ResolvedAuthSession
  > = (_request, _reply, { auth, params, idempotency }) =>
    stopProductionForPlayer(services, auth.playerId, params.buildingId, idempotency)

  const session = requireSession(services)
  registerContractRoute(app, routes.startProduction, handleStartProduction, session)
  registerContractRoute(app, routes.stopProduction, handleStopProduction, session)
}
