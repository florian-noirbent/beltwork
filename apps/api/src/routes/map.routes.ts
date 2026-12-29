import { apiRoutes } from '@beltwork/contracts'
import type { FastifyInstance } from 'fastify'
import { registerContractRoute, type ContractRouteHandler } from '../http/contract-route.js'
import { requireSession, requireSessionOfPoll } from '../http/session.js'
import { getMapSnapshot, scanAsteroidForPlayer } from '../services/map.service.js'
import { listShipsOfOtherPlayers } from '../services/map-ships.service.js'
import { getStationProfile } from '../services/station-profile.service.js'
import type { AppServices, ResolvedAuthSession } from '../types/api.js'

const routes = apiRoutes.map

export function registerMapRoutes(app: FastifyInstance, services: AppServices): void {
  const handleMap: ContractRouteHandler<typeof routes.getMap, ResolvedAuthSession> = async (
    _request,
    _reply,
    { auth, query },
  ) => {
    return getMapSnapshot(services, {
      playerId: auth.playerId,
      area: query.bbox ?? null,
      at: services.clock.now().getTime(),
    })
  }

  const handleMapShips: ContractRouteHandler<
    typeof routes.getMapShips,
    ResolvedAuthSession
  > = async (_request, _reply, { auth, query }) =>
    listShipsOfOtherPlayers(services, {
      playerId: auth.playerId,
      since: query.since ?? null,
      at: services.clock.now().getTime(),
    })

  const handleScanAsteroid: ContractRouteHandler<
    typeof routes.scanAsteroid,
    ResolvedAuthSession
  > = async (_request, _reply, { auth, params }) => {
    return scanAsteroidForPlayer(services, auth.playerId, params.id)
  }

  const handleStationProfile: ContractRouteHandler<
    typeof routes.getStationProfile,
    ResolvedAuthSession
  > = async (_request, _reply, { params }) => getStationProfile(services, params.id)

  const session = requireSession(services)
  registerContractRoute(app, routes.getMap, handleMap, session)
  registerContractRoute(app, routes.getMapShips, handleMapShips, requireSessionOfPoll(services))
  registerContractRoute(app, routes.getStationProfile, handleStationProfile, session)
  registerContractRoute(app, routes.scanAsteroid, handleScanAsteroid, session)
}
