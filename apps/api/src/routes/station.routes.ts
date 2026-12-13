import { apiRoutes } from '@beltwork/contracts'
import type { FastifyInstance } from 'fastify'
import { ApiError } from '../errors/api-error.js'
import { registerContractRoute, type ContractRouteHandler } from '../http/contract-route.js'
import { requireSession } from '../http/session.js'
import {
  createStationBuildingForPlayer,
  getStationSnapshotForPlayer,
  upgradeStationBuildingForPlayer,
} from '../services/station.service.js'
import type { AppServices, ResolvedAuthSession } from '../types/api.js'

const routes = apiRoutes.station

export function registerStationRoutes(app: FastifyInstance, services: AppServices): void {
  const handleStation: ContractRouteHandler<typeof routes.getStation, ResolvedAuthSession> = async (
    _request,
    _reply,
    { auth },
  ) => {
    const snapshot = await getStationSnapshotForPlayer(services, auth.playerId)
    if (!snapshot) {
      throw new ApiError('station_not_found')
    }

    return snapshot
  }

  const handleCreateBuilding: ContractRouteHandler<
    typeof routes.createBuilding,
    ResolvedAuthSession
  > = (_request, _reply, { auth, body }) =>
    createStationBuildingForPlayer(services, auth.playerId, {
      buildingType: body.building_type,
      slotIndex: body.slot_index,
    })

  const handleUpgradeBuilding: ContractRouteHandler<
    typeof routes.upgradeBuilding,
    ResolvedAuthSession
  > = (_request, _reply, { auth, params }) =>
    upgradeStationBuildingForPlayer(services, auth.playerId, {
      buildingId: params.buildingId,
    })

  const session = requireSession(services)
  registerContractRoute(app, routes.getStation, handleStation, session)
  registerContractRoute(app, routes.createBuilding, handleCreateBuilding, session)
  registerContractRoute(app, routes.upgradeBuilding, handleUpgradeBuilding, session)
}
