import { apiRoutes, CHAT_PAGE_MAX_SIZE, type ChatMessage } from '@beltwork/contracts'
import { errorCodeOf } from '../game/view.js'
import type { GameApi } from '../ports.js'

/** The answer of the chat: what was asked for, or why not. */
export type ChatReply<Value> =
  | { readonly kind: 'ok'; readonly value: Value }
  | { readonly kind: 'refused'; readonly code: string }

/** The world chat. */
export interface ChatClient {
  /** The newest messages, oldest first. */
  latest(limit: number): Promise<ChatReply<readonly ChatMessage[]>>
  send(body: string): Promise<ChatReply<ChatMessage>>
}

/** The world chat through the game API. */
export function apiChatClient(api: GameApi): ChatClient {
  return {
    async latest(limit) {
      const reply = await api.request(apiRoutes.chat.listMessages, {
        query: { limit: String(Math.min(limit, CHAT_PAGE_MAX_SIZE)) },
      })
      return reply.status === 200
        ? { kind: 'ok', value: reply.body.messages }
        : { kind: 'refused', code: errorCodeOf(reply.body) }
    },
    async send(body) {
      const reply = await api.request(apiRoutes.chat.postMessage, { body: { body } })
      return reply.status === 200
        ? { kind: 'ok', value: reply.body.message }
        : { kind: 'refused', code: errorCodeOf(reply.body) }
    },
  }
}
