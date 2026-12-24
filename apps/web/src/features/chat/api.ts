import { apiRoutes, type ChatMessagesResponse, type PostedChatMessage } from '@beltwork/contracts'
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
