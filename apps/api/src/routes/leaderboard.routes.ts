import { apiRoutes } from '@beltwork/contracts'
import type { FastifyInstance } from 'fastify'
import { registerContractRoute, type ContractRouteHandler } from '../http/contract-route.js'
import { requireSession } from '../http/session.js'
import { createNetWorthLeaderboard } from '../services/leaderboard.service.js'
import type { AppServices, ResolvedAuthSession } from '../types/api.js'

const routes = apiRoutes.leaderboard

/**
 * Registers `GET /v1/leaderboard`, the net worth leaderboard (ADR-0012). The leaderboard and its
 * cache are built here, once per server, so each API process keeps its own cache.
 *
 * @param app Fastify instance.
 * @param services Services the handler uses.
 */
export function registerLeaderboardRoutes(app: FastifyInstance, services: AppServices): void {
  const leaderboard = createNetWorthLeaderboard(services)

  const handleLeaderboard: ContractRouteHandler<
    typeof routes.getLeaderboard,
    ResolvedAuthSession
  > = (_request, _reply, { auth }) => leaderboard.readForPlayer(auth.playerId)

  registerContractRoute(app, routes.getLeaderboard, handleLeaderboard, requireSession(services))
}
