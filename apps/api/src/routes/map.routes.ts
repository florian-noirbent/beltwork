import { apiRoutes } from '@beltwork/contracts'
import type { FastifyInstance } from 'fastify'
import { ApiError } from '../errors/api-error.js'
import { registerContractRoute, type ContractRouteHandler } from '../http/contract-route.js'
import { requireSession } from '../http/session.js'
import { getMapSnapshot, scanAsteroidForPlayer } from '../services/map.service.js'
import type { AppServices, ResolvedAuthSession } from '../types/api.js'

const routes = apiRoutes.map

export function registerMapRoutes(app: FastifyInstance, services: AppServices): void {
  const handleMap: ContractRouteHandler<typeof routes.getMap, ResolvedAuthSession> = async (
    _request,
    _reply,
    { auth, query },
  ) => {
    return getMapSnapshot(services, { playerId: auth.playerId, area: query.bbox ?? null })
  }

  const handleScanAsteroid: ContractRouteHandler<
    typeof routes.scanAsteroid,
    ResolvedAuthSession
  > = async (_request, _reply, { auth, params }) => {
    const scan = await scanAsteroidForPlayer(services, auth.playerId, params.id)
    if (!scan) {
      throw new ApiError('asteroid_not_found')
    }
    return scan
  }

  const session = requireSession(services)
  registerContractRoute(app, routes.getMap, handleMap, session)
  registerContractRoute(app, routes.scanAsteroid, handleScanAsteroid, session)
}
