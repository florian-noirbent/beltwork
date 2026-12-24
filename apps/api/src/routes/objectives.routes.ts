import { apiRoutes } from '@beltwork/contracts'
import type { FastifyInstance } from 'fastify'
import { registerContractRoute, type ContractRouteHandler } from '../http/contract-route.js'
import { requireSession } from '../http/session.js'
import { getObjectivesForPlayer } from '../services/objectives.service.js'
import type { AppServices, ResolvedAuthSession } from '../types/api.js'

const routes = apiRoutes.objective

export function registerObjectiveRoutes(app: FastifyInstance, services: AppServices): void {
  const handleObjectives: ContractRouteHandler<
    typeof routes.listObjectives,
    ResolvedAuthSession
  > = (_request, _reply, { auth }) => getObjectivesForPlayer(services, auth.playerId)

  registerContractRoute(app, routes.listObjectives, handleObjectives, requireSession(services))
}
