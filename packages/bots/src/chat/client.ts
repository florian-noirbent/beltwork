import { apiRoutes, CHAT_PAGE_MAX_SIZE, type ChatMessage } from '@beltwork/contracts'
import { errorCodeOf } from '../game/view.js'
import type { GameApi } from '../ports.js'

type ChatReply<Value> =
  | { readonly kind: 'ok'; readonly value: Value }
  | { readonly kind: 'refused'; readonly code: string }

export interface ChatClient {
  /** Oldest first. */
  latest(limit: number): Promise<ChatReply<readonly ChatMessage[]>>
  send(body: string): Promise<ChatReply<ChatMessage>>
}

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
