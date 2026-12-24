import { apiRoutes } from '@beltwork/contracts'
import type { FastifyInstance } from 'fastify'
import { registerContractRoute, type ContractRouteHandler } from '../http/contract-route.js'
import { requireSession } from '../http/session.js'
import { createNetWorthLeaderboard } from '../services/leaderboard.service.js'
import type { AppServices, ResolvedAuthSession } from '../types/api.js'

const routes = apiRoutes.leaderboard

export function registerLeaderboardRoutes(app: FastifyInstance, services: AppServices): void {
  const leaderboard = createNetWorthLeaderboard(services)

  const handleLeaderboard: ContractRouteHandler<
    typeof routes.getLeaderboard,
    ResolvedAuthSession
  > = (_request, _reply, { auth }) => leaderboard.readForPlayer(auth.playerId)

  registerContractRoute(app, routes.getLeaderboard, handleLeaderboard, requireSession(services))
}
