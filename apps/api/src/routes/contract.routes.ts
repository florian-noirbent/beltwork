import { apiRoutes } from '@beltwork/contracts'
import type { FastifyInstance } from 'fastify'
import { ApiError } from '../errors/api-error.js'
import { registerContractRoute, type ContractRouteHandler } from '../http/contract-route.js'
import { requireSession } from '../http/session.js'
import {
  decodeLeaderboardCursor,
  getContractLeaderboard,
  listContractsForPlayer,
  quoteDeliveryForPlayer,
} from '../services/contract.service.js'
import type { AppServices, ResolvedAuthSession } from '../types/api.js'

const routes = apiRoutes.contract

/**
 * Decodes the `cursor` query parameter of a leaderboard page.
 *
 * @param rawCursor Value of the parameter, if sent.
 * @returns The rows to skip from the top: zero for the first page.
 * @throws ApiError `invalid_payload` when the cursor is not one the route made.
 */
function leaderboardOffset(rawCursor: string | undefined): number {
  if (rawCursor === undefined) {
    return 0
  }
  const offset = decodeLeaderboardCursor(rawCursor)
  if (offset === null) {
    throw new ApiError('invalid_payload', [
      { code: 'custom', path: ['cursor'], message: 'Invalid leaderboard cursor' },
    ])
  }
  return offset
}

/**
 * Registers the contract routes: `GET /v1/contracts`, `GET /v1/contracts/:contractId/leaderboard`
 * and `POST /v1/contracts/quotes`. The delivery commit is `POST /v1/trade/trips` with the
 * destination `cycler` (`trade.routes.ts`).
 *
 * @param app Fastify instance.
 * @param services Services the handlers use.
 */
export function registerContractRoutes(app: FastifyInstance, services: AppServices): void {
  const handleListContracts: ContractRouteHandler<
    typeof routes.listContracts,
    ResolvedAuthSession
  > = (_request, _reply, { auth, query }) =>
    listContractsForPlayer(services, auth.playerId, query.week)

  const handleGetLeaderboard: ContractRouteHandler<
    typeof routes.getLeaderboard,
    ResolvedAuthSession
  > = (_request, _reply, { auth, params, query }) =>
    getContractLeaderboard(
      services,
      auth.playerId,
      params.contractId,
      leaderboardOffset(query.cursor),
    )

  const handleCreateQuote: ContractRouteHandler<typeof routes.createQuote, ResolvedAuthSession> = (
    _request,
    _reply,
    { auth, body },
  ) => quoteDeliveryForPlayer(services, auth.playerId, body)

  const session = requireSession(services)
  registerContractRoute(app, routes.listContracts, handleListContracts, session)
  registerContractRoute(app, routes.getLeaderboard, handleGetLeaderboard, session)
  registerContractRoute(app, routes.createQuote, handleCreateQuote, session)
}
