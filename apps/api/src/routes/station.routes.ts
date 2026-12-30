import { apiRoutes } from '@beltwork/contracts'
import type { FastifyInstance } from 'fastify'
import { ApiError } from '../errors/api-error.js'
import { registerContractRoute, type ContractRouteHandler } from '../http/contract-route.js'
import { requireSession } from '../http/session.js'
import { discardGoodsForPlayer } from '../services/inventory.service.js'
import {
  cancelStationConstructionForPlayer,
  cancelWaitingBuildForPlayer,
  createStationBuildingForPlayer,
  getStationSnapshotForPlayer,
  moveStationBuildingForPlayer,
  upgradeStationBuildingForPlayer,
} from '../services/station.service.js'
import { setStationCourseForPlayer } from '../services/station-course.service.js'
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
  > = (_request, _reply, { auth, body, idempotency }) =>
    createStationBuildingForPlayer(
      services,
      auth.playerId,
      { buildingType: body.building_type, slotIndex: body.slot_index, queue: body.queue },
      idempotency,
    )

  const handleUpdateBuilding: ContractRouteHandler<
    typeof routes.updateBuilding,
    ResolvedAuthSession
  > = (_request, _reply, { auth, params, body, idempotency }) => {
    const input = { buildingId: params.buildingId }
    switch (body.action) {
      case 'upgrade':
        return upgradeStationBuildingForPlayer(
          services,
          auth.playerId,
          { ...input, queue: body.queue },
          idempotency,
        )
      case 'cancel':
        return cancelStationConstructionForPlayer(services, auth.playerId, input, idempotency)
      case 'move':
        return moveStationBuildingForPlayer(
          services,
          auth.playerId,
          { ...input, slotIndex: body.slot_index },
          idempotency,
        )
    }
  }

  const handleCancelWaitingBuild: ContractRouteHandler<
    typeof routes.cancelWaitingBuild,
    ResolvedAuthSession
  > = (_request, _reply, { auth, params, idempotency }) =>
    cancelWaitingBuildForPlayer(services, auth.playerId, params.jobId, idempotency)

  const handleDiscardGoods: ContractRouteHandler<
    typeof routes.discardGoods,
    ResolvedAuthSession
  > = (_request, _reply, { auth, body, idempotency }) =>
    discardGoodsForPlayer(
      services,
      auth.playerId,
      { resourceKey: body.resource_key, amount: body.amount },
      idempotency,
    )

  const handleSetCourse: ContractRouteHandler<typeof routes.setCourse, ResolvedAuthSession> = (
    _request,
    _reply,
    { auth, body, idempotency },
  ) => setStationCourseForPlayer(services, auth.playerId, { x: body.x, y: body.y }, idempotency)

  const session = requireSession(services)
  registerContractRoute(app, routes.getStation, handleStation, session)
  registerContractRoute(app, routes.createBuilding, handleCreateBuilding, session)
  registerContractRoute(app, routes.updateBuilding, handleUpdateBuilding, session)
  registerContractRoute(app, routes.cancelWaitingBuild, handleCancelWaitingBuild, session)
  registerContractRoute(app, routes.setCourse, handleSetCourse, session)
  registerContractRoute(app, routes.discardGoods, handleDiscardGoods, session)
}
