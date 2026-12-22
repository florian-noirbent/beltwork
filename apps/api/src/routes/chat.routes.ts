import { apiRoutes } from '@beltwork/contracts'
import type { FastifyInstance } from 'fastify'
import { registerContractRoute, type ContractRouteHandler } from '../http/contract-route.js'
import { requireSession } from '../http/session.js'
import { listChatMessages, postChatMessage } from '../services/chat.service.js'
import type { AppServices, ResolvedAuthSession } from '../types/api.js'

const routes = apiRoutes.chat

/**
 * Registers the world chat: `GET /v1/chat/messages` and `POST /v1/chat/messages`.
 *
 * @param app Fastify instance.
 * @param services Services the handlers use.
 */
export function registerChatRoutes(app: FastifyInstance, services: AppServices): void {
  const handleList: ContractRouteHandler<typeof routes.listMessages, ResolvedAuthSession> = (
    _request,
    _reply,
    { auth, query },
  ) => listChatMessages(services, auth.playerId, query)

  registerContractRoute(app, routes.listMessages, handleList, requireSession(services))

  const handlePost: ContractRouteHandler<typeof routes.postMessage, ResolvedAuthSession> = (
    _request,
    _reply,
    { auth, body },
  ) => postChatMessage(services, auth.playerId, body.body)

  registerContractRoute(app, routes.postMessage, handlePost, requireSession(services))
}
