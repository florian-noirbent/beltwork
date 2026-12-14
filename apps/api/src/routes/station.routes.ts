import { apiRoutes } from '@beltwork/contracts'
import type { FastifyInstance } from 'fastify'
import { registerContractRoute, type ContractRouteHandler } from '../http/contract-route.js'
import { requireSession } from '../http/session.js'
import {
  createStationBuildingForPlayer,
  getStationSnapshotForPlayer,
  StationBuildError,
  upgradeStationBuildingForPlayer,
} from '../services/station.service.js'
import type { AppServices, ResolvedAuthSession } from '../types/api.js'

const routes = apiRoutes.station

export function registerStationRoutes(app: FastifyInstance, services: AppServices): void {
  const handleStation: ContractRouteHandler<typeof routes.getStation, ResolvedAuthSession> = async (
    _request,
    reply,
    { auth },
  ) => {
    const snapshot = await getStationSnapshotForPlayer(services, auth.playerId)
    if (!snapshot) {
      return reply.code(404).send({ error: 'station_not_found' })
    }

    return snapshot
  }

  const handleCreateBuilding: ContractRouteHandler<
    typeof routes.createBuilding,
    ResolvedAuthSession
  > = async (_request, reply, { auth, body }) => {
    try {
      return await createStationBuildingForPlayer(services, auth.playerId, {
        buildingType: body.building_type,
        slotIndex: body.slot_index,
      })
    } catch (error) {
      if (!(error instanceof StationBuildError)) {
        throw error
      }

      switch (error.code) {
        case 'station_not_found':
          return reply.code(404).send({ error: error.code })
        case 'unsupported_building_type':
        case 'invalid_slot_index':
          return reply.code(400).send({ error: error.code })
        case 'slot_occupied':
        case 'building_type_already_exists':
          return reply.code(409).send({ error: error.code })
        default:
          // Codes this command never raises are bugs, not client errors.
          throw error
      }
    }
  }

  const handleUpgradeBuilding: ContractRouteHandler<
    typeof routes.upgradeBuilding,
    ResolvedAuthSession
  > = async (_request, reply, { auth, params }) => {
    try {
      return await upgradeStationBuildingForPlayer(services, auth.playerId, {
        buildingId: params.buildingId,
      })
    } catch (error) {
      if (!(error instanceof StationBuildError)) {
        throw error
      }

      switch (error.code) {
        case 'station_not_found':
        case 'building_not_found':
          return reply.code(404).send({ error: error.code })
        case 'building_already_upgrading':
          return reply.code(409).send({ error: error.code })
        default:
          // Codes this command never raises are bugs, not client errors.
          throw error
      }
    }
  }

  const session = requireSession(services)
  registerContractRoute(app, routes.getStation, handleStation, session)
  registerContractRoute(app, routes.createBuilding, handleCreateBuilding, session)
  registerContractRoute(app, routes.upgradeBuilding, handleUpgradeBuilding, session)
}
