import { apiRoutes } from '@beltwork/contracts'
import type { FastifyInstance } from 'fastify'
import { registerContractRoute, type ContractRouteHandler } from '../http/contract-route.js'
import { requireSession } from '../http/session.js'
import {
  createHelpRequest,
  getHelp,
  sendHelp,
  withdrawHelpRequest,
} from '../services/help.service.js'
import type { AppServices, ResolvedAuthSession } from '../types/api.js'

const routes = apiRoutes.help

export function registerHelpRoutes(app: FastifyInstance, services: AppServices): void {
  const handleGetHelp: ContractRouteHandler<typeof routes.getHelp, ResolvedAuthSession> = (
    _request,
    _reply,
    { auth },
  ) => getHelp(services, auth.playerId)

  const handleCreateRequest: ContractRouteHandler<
    typeof routes.createRequest,
    ResolvedAuthSession
  > = (_request, _reply, { auth, body }) =>
    createHelpRequest(services, auth.playerId, body.option_id)

  const handleWithdrawRequest: ContractRouteHandler<
    typeof routes.withdrawRequest,
    ResolvedAuthSession
  > = (_request, _reply, { auth }) => withdrawHelpRequest(services, auth.playerId)

  const handleSendHelp: ContractRouteHandler<typeof routes.sendHelp, ResolvedAuthSession> = (
    _request,
    _reply,
    { auth, params, idempotency },
  ) => sendHelp(services, auth.playerId, params.id, idempotency)

  const session = requireSession(services)
  registerContractRoute(app, routes.getHelp, handleGetHelp, session)
  registerContractRoute(app, routes.createRequest, handleCreateRequest, session)
  registerContractRoute(app, routes.withdrawRequest, handleWithdrawRequest, session)
  registerContractRoute(app, routes.sendHelp, handleSendHelp, session)
}
