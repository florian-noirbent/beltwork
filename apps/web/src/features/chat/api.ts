import {
  apiRoutes,
  type BlockedPlayer,
  type ChatDecision,
  type ChatMessagesResponse,
  type ChatReportReason,
  type ChatReportView,
  type PostedChatMessage,
} from '@beltwork/contracts'
import { callRoute } from '../../api/contractClient'

export type ChatPagePosition = { after: number } | { before: number } | null

export function fetchChatMessages(position: ChatPagePosition): Promise<ChatMessagesResponse> {
  const query =
    position === null
      ? {}
      : 'after' in position
        ? { after: String(position.after) }
        : { before: String(position.before) }
  return callRoute(apiRoutes.chat.listMessages, { query })
}

export function postChatMessage(body: string): Promise<PostedChatMessage> {
  return callRoute(apiRoutes.chat.postMessage, { body: { body } })
}

export async function reportChatMessage(
  messageId: number,
  reason: ChatReportReason,
): Promise<void> {
  await callRoute(apiRoutes.chat.reportMessage, {
    params: { messageId: String(messageId) },
    body: { reason },
  })
}

/** Both answer every player who is blocked now. */
export async function blockPlayer(playerId: string): Promise<BlockedPlayer[]> {
  return (await callRoute(apiRoutes.chat.blockPlayer, { params: { playerId } })).blocked_players
}

export async function unblockPlayer(playerId: string): Promise<BlockedPlayer[]> {
  return (await callRoute(apiRoutes.chat.unblockPlayer, { params: { playerId } })).blocked_players
}

/** For the publisher, whose email about a report holds the token. */
export function fetchChatReport(token: string): Promise<ChatReportView> {
  return callRoute(apiRoutes.chatModeration.viewReport, { body: { token } })
}

export function decideOnChatReport(token: string, decision: ChatDecision): Promise<ChatReportView> {
  return callRoute(apiRoutes.chatModeration.decide, { body: { ...decision, token } })
}
