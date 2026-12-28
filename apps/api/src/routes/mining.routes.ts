import { apiRoutes } from '@beltwork/contracts'
import type { FastifyInstance } from 'fastify'
import { registerContractRoute, type ContractRouteHandler } from '../http/contract-route.js'
import { requireSession } from '../http/session.js'
import {
  cancelWaitingTripForPlayer,
  recallMiningOperationForPlayer,
  startMiningOperationForPlayer,
} from '../services/mining.service.js'
import type { AppServices, ResolvedAuthSession } from '../types/api.js'

const routes = apiRoutes.mining

export function registerMiningRoutes(app: FastifyInstance, services: AppServices): void {
  const handleStartMiningOperation: ContractRouteHandler<
    typeof routes.startOperation,
    ResolvedAuthSession
  > = (_request, _reply, { auth, body, idempotency }) =>
    startMiningOperationForPlayer(
      services,
      auth.playerId,
      { asteroidId: body.asteroid_id, queue: body.queue },
      idempotency,
    )

  const handleRecallMiningOperation: ContractRouteHandler<
    typeof routes.recallOperation,
    ResolvedAuthSession
  > = (_request, _reply, { auth, params, idempotency }) =>
    recallMiningOperationForPlayer(
      services,
      auth.playerId,
      { operationId: params.operationId },
      idempotency,
    )

  const handleCancelWaitingTrip: ContractRouteHandler<
    typeof routes.cancelWaitingTrip,
    ResolvedAuthSession
  > = (_request, _reply, { auth, params, idempotency }) =>
    cancelWaitingTripForPlayer(services, auth.playerId, params.tripId, idempotency)

  const session = requireSession(services)
  registerContractRoute(app, routes.startOperation, handleStartMiningOperation, session)
  registerContractRoute(app, routes.cancelWaitingTrip, handleCancelWaitingTrip, session)
  registerContractRoute(app, routes.recallOperation, handleRecallMiningOperation, session)
}
