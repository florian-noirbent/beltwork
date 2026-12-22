import type { RouteContract } from '@beltwork/contracts'
import { z } from 'zod'
import { errorCodeOf } from '../game/view.js'
import type { GameApi } from '../ports.js'

/**
 * The world chat as a bot uses it. This file is the only one that knows the routes: when
 * `@beltwork/contracts` declares them, `chatRoutes` here is replaced by its import.
 */

/** The longest message that the chat accepts, in characters. */
export const CHAT_MESSAGE_MAX_CHARS = 280

/** The most messages that one page holds. */
export const CHAT_PAGE_MAX = 100

export const chatMessageSchema = z.object({
  id: z.int(),
  author_name: z.string(),
  body: z.string(),
  sent_at: z.string(),
  is_own: z.boolean(),
})

export type ChatMessage = z.infer<typeof chatMessageSchema>

const chatErrorSchema = z.object({ error: z.string() })

const chatErrors = {
  400: chatErrorSchema,
  401: chatErrorSchema,
  403: chatErrorSchema,
  404: chatErrorSchema,
  409: chatErrorSchema,
  422: chatErrorSchema,
  429: chatErrorSchema,
} as const

export const chatRoutes = {
  listMessages: {
    method: 'GET',
    path: '/v1/chat/messages',
    summary: 'Return a page of the world chat, oldest first.',
    query: z.object({ after: z.string().optional(), limit: z.string().optional() }),
    responses: {
      200: z.object({ messages: z.array(chatMessageSchema), has_more: z.boolean() }),
      ...chatErrors,
    },
  },
  sendMessage: {
    method: 'POST',
    path: '/v1/chat/messages',
    summary: 'Send a message to the world chat.',
    body: z.object({ body: z.string() }),
    responses: { 200: z.object({ message: chatMessageSchema }), ...chatErrors },
  },
} as const satisfies Record<string, RouteContract>

/** The answer of the chat: what was asked for, or why not. `unavailable`: the server has no chat. */
export type ChatReply<Value> =
  | { readonly kind: 'ok'; readonly value: Value }
  | { readonly kind: 'unavailable' }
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
      const reply = await api.request(chatRoutes.listMessages, {
        query: { limit: String(Math.min(limit, CHAT_PAGE_MAX)) },
      })
      return reply.status === 200
        ? { kind: 'ok', value: reply.body.messages }
        : failure(reply.status, reply.body)
    },
    async send(body) {
      const reply = await api.request(chatRoutes.sendMessage, { body: { body } })
      return reply.status === 200
        ? { kind: 'ok', value: reply.body.message }
        : failure(reply.status, reply.body)
    },
  }
}

function failure(
  status: number,
  body: unknown,
): Exclude<ChatReply<never>, { readonly kind: 'ok' }> {
  return status === 404 ? { kind: 'unavailable' } : { kind: 'refused', code: errorCodeOf(body) }
}
