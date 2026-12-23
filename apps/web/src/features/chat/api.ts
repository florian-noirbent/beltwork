import { apiRoutes, type ChatMessagesResponse, type PostedChatMessage } from '@beltwork/contracts'
import { callRoute } from '../../api/contractClient'

/**
 * The calls of the world chat. Each response is parsed with its route contract (see
 * `api/contractClient.ts` for the errors these throw).
 */

/** The message a page of the chat starts after or ends before; neither asks for the newest page. */
export type ChatPagePosition = { after: number } | { before: number } | null

/**
 * Loads a page of the world chat, oldest message first.
 *
 * @param position Where the page starts or ends, or `null` for the newest page.
 * @returns The page.
 */
export function fetchChatMessages(position: ChatPagePosition): Promise<ChatMessagesResponse> {
  const query =
    position === null
      ? {}
      : 'after' in position
        ? { after: String(position.after) }
        : { before: String(position.before) }
  return callRoute(apiRoutes.chat.listMessages, { query })
}

/**
 * Posts a message to the world chat.
 *
 * @param body The text as typed; the API normalizes it.
 * @returns The message as stored, and the id of the one before it.
 */
export function postChatMessage(body: string): Promise<PostedChatMessage> {
  return callRoute(apiRoutes.chat.postMessage, { body: { body } })
}
