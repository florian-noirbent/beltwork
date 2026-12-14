import { apiRoutes } from '@beltwork/contracts'
import type { FastifyInstance } from 'fastify'
import { registerContractRoute, type ContractRouteHandler } from '../http/contract-route.js'
import { requireSession } from '../http/session.js'
import {
  MiningOperationError,
  recallMiningOperationForPlayer,
  startMiningOperationForPlayer,
} from '../services/mining.service.js'
import type { AppServices, ResolvedAuthSession } from '../types/api.js'

const routes = apiRoutes.mining

export function registerMiningRoutes(app: FastifyInstance, services: AppServices): void {
  const handleStartMiningOperation: ContractRouteHandler<
    typeof routes.startOperation,
    ResolvedAuthSession
  > = async (_request, reply, { auth, body }) => {
    try {
      return await startMiningOperationForPlayer(services, auth.playerId, {
        asteroidId: body.asteroid_id,
      })
    } catch (error) {
      if (!(error instanceof MiningOperationError)) {
        throw error
      }

      switch (error.code) {
        case 'station_not_found':
        case 'asteroid_not_found':
          return reply.code(404).send({ error: error.code })
        case 'no_available_mining_rig':
          return reply.code(409).send({ error: error.code })
        default:
          // Codes this command never raises are bugs, not client errors.
          throw error
      }
    }
  }

  const handleRecallMiningOperation: ContractRouteHandler<
    typeof routes.recallOperation,
    ResolvedAuthSession
  > = async (_request, reply, { auth, params }) => {
    try {
      return await recallMiningOperationForPlayer(services, auth.playerId, {
        operationId: params.operationId,
      })
    } catch (error) {
      if (!(error instanceof MiningOperationError)) {
        throw error
      }

      switch (error.code) {
        case 'station_not_found':
        case 'asteroid_not_found':
        case 'operation_not_found':
          return reply.code(404).send({ error: error.code })
        case 'operation_not_recallable':
          return reply.code(409).send({ error: error.code })
        default:
          // Codes this command never raises are bugs, not client errors.
          throw error
      }
    }
  }

  const session = requireSession(services)
  registerContractRoute(app, routes.startOperation, handleStartMiningOperation, session)
  registerContractRoute(app, routes.recallOperation, handleRecallMiningOperation, session)
}
