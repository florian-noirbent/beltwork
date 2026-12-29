import { apiRoutes } from '@beltwork/contracts'
import type { FastifyInstance } from 'fastify'
import { registerContractRoute, type ContractRouteHandler } from '../http/contract-route.js'
import { requireSession } from '../http/session.js'
import { blockPlayer, unblockPlayer } from '../services/chat-block.service.js'
import { decideOnReport, reportChatMessage, viewReport } from '../services/chat-report.service.js'
import { listChatMessages, postChatMessage } from '../services/chat.service.js'
import type { AppServices, ResolvedAuthSession } from '../types/api.js'

const routes = apiRoutes.chat

const moderationRoutes = apiRoutes.chatModeration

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

  const handleReport: ContractRouteHandler<
    typeof routes.reportMessage,
    ResolvedAuthSession
  > = async (_request, _reply, { auth, params, body }) => {
    await reportChatMessage(services, auth.playerId, params.messageId, body.reason)
    return { ok: true }
  }

  registerContractRoute(app, routes.reportMessage, handleReport, requireSession(services))

  const handleBlock: ContractRouteHandler<typeof routes.blockPlayer, ResolvedAuthSession> = async (
    _request,
    _reply,
    { auth, params },
  ) => ({ blocked_players: await blockPlayer(services, auth.playerId, params.playerId) })

  registerContractRoute(app, routes.blockPlayer, handleBlock, requireSession(services))

  const handleUnblock: ContractRouteHandler<
    typeof routes.unblockPlayer,
    ResolvedAuthSession
  > = async (_request, _reply, { auth, params }) => ({
    blocked_players: await unblockPlayer(services, auth.playerId, params.playerId),
  })

  registerContractRoute(app, routes.unblockPlayer, handleUnblock, requireSession(services))

  registerContractRoute(app, moderationRoutes.viewReport, (_request, _reply, { body }) =>
    viewReport(services, body.token),
  )

  registerContractRoute(app, moderationRoutes.decide, (_request, _reply, { body }) => {
    const { token, ...decision } = body
    return decideOnReport(services, token, decision)
  })
}
