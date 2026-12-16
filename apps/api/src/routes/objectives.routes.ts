import { apiRoutes } from '@beltwork/contracts'
import type { FastifyInstance } from 'fastify'
import { registerContractRoute, type ContractRouteHandler } from '../http/contract-route.js'
import { requireSession } from '../http/session.js'
import { getObjectivesForPlayer } from '../services/objectives.service.js'
import type { AppServices, ResolvedAuthSession } from '../types/api.js'

const routes = apiRoutes.objective

/**
 * Registers `GET /v1/objectives`, the objectives of the guided first session with the caller's
 * progress (roadmap item `P8-01`).
 *
 * @param app Fastify instance.
 * @param services Services the handler uses.
 */
export function registerObjectiveRoutes(app: FastifyInstance, services: AppServices): void {
  const handleObjectives: ContractRouteHandler<
    typeof routes.listObjectives,
    ResolvedAuthSession
  > = (_request, _reply, { auth }) => getObjectivesForPlayer(services, auth.playerId)

  registerContractRoute(app, routes.listObjectives, handleObjectives, requireSession(services))
}
