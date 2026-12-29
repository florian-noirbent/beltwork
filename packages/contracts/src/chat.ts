import { z } from 'zod'
import {
  entityIdSchema,
  isoDateTimeSchema,
  requestUuidSchema,
  singleQueryValueSchema,
} from './common.js'
import {
  apiErrorSchema,
  apiErrorWithDetailsSchema,
  CHAT_BANNED_ERROR_CODE,
  CHAT_CHECK_UNAVAILABLE_ERROR_CODE,
  CHAT_MESSAGE_REFUSED_ERROR_CODE,
  CHAT_SUSPENDED_ERROR_CODE,
  CHAT_TOO_FAST_ERROR_CODE,
  invalidPayloadErrorSchema,
  RATE_LIMITED_ERROR_CODE,
  rateLimitedErrorSchema,
  unauthorizedErrorSchema,
} from './errors.js'
import type { RouteContract } from './route.js'

/** In UTF-16 code units, like `String.length` and an input's `maxlength`. */
export const CHAT_MESSAGE_MAX_LENGTH = 280

export const CHAT_PAGE_MAX_SIZE = 100

export const CHAT_PAGE_DEFAULT_SIZE = 50

const SPACES_AND_CONTROLS = /[\s\p{Cc}]+/gu

/** They would change the direction of other players' messages. */
const DIRECTION_CONTROLS = /[\u202a-\u202e\u2066-\u2069]/gu

const VISIBLE_CHARACTER = /[\p{L}\p{N}\p{P}\p{S}]/u

/**
 * White space and control characters become one space, direction controls are dropped and the ends
 * are trimmed.
 */
function normalizeChatText(text: string): string {
  return text.replace(DIRECTION_CONTROLS, '').replace(SPACES_AND_CONTROLS, ' ').trim()
}

/** At least one character must be visible. */
export const chatMessageBodySchema = z
  .string()
  .transform(normalizeChatText)
  .pipe(
    z
      .string()
      .max(CHAT_MESSAGE_MAX_LENGTH)
      .regex(VISIBLE_CHARACTER, { message: 'Expected a message with visible text' }),
  )

/** Grows with each message. */
export const chatMessageIdSchema = z.int().positive()

export const chatMessageSchema = z.strictObject({
  id: chatMessageIdSchema,
  /** To hide the messages of a blocked player. `null` on the oldest messages of deleted players. */
  author_id: entityIdSchema.nullable(),
  /** Two players may have the same name. */
  author_name: z.string(),
  body: z.string(),
  sent_at: isoDateTimeSchema,
  is_own: z.boolean(),
})

export type ChatMessage = z.infer<typeof chatMessageSchema>

/** In decimal digits. */
const queryIntegerSchema = singleQueryValueSchema
  .pipe(z.string().regex(/^\d{1,16}$/, { message: 'Expected a positive integer' }))
  .transform(Number)
  .pipe(z.int().positive())

/**
 * `before` asks for the page that ends just before that message, `after` for the page that starts
 * just after it, and neither for the newest page. The message need not exist any more.
 */
export const chatMessagesQuerySchema = z
  .object({
    before: queryIntegerSchema.optional(),
    after: queryIntegerSchema.optional(),
    limit: queryIntegerSchema.pipe(z.int().max(CHAT_PAGE_MAX_SIZE)).optional(),
  })
  .refine(({ before, after }) => before === undefined || after === undefined, {
    path: ['after'],
    message: 'before and after cannot be used together',
  })

export type ChatMessagesQuery = z.output<typeof chatMessagesQuerySchema>

/** A player whose messages the reader does not want to see. */
const blockedPlayerSchema = z.strictObject({
  player_id: entityIdSchema,
  /** The name on their messages when the reader blocked them. */
  display_name: z.string(),
})

export type BlockedPlayer = z.infer<typeof blockedPlayerSchema>

/** Every player the reader blocked, the last one first. */
const blockedPlayersSchema = z.array(blockedPlayerSchema)

export const chatMessagesResponseSchema = z.strictObject({
  /**
   * Oldest first, whatever the direction of the request. The messages of blocked players are among
   * them, so that every reader pages alike; the client hides them.
   */
  messages: z.array(chatMessageSchema).max(CHAT_PAGE_MAX_SIZE),
  /** Whether more messages follow in the direction of the request. */
  has_more: z.boolean(),
  blocked_players: blockedPlayersSchema,
})

export type ChatMessagesResponse = z.infer<typeof chatMessagesResponseSchema>

const chatMessagePostRequestSchema = z.strictObject({
  body: chatMessageBodySchema,
})

/**
 * A client that holds the chat up to `previous_id` appends `message`. Any other client missed
 * something and reads the messages after its last one.
 */
export const postedChatMessageSchema = z.strictObject({
  message: chatMessageSchema,
  /** `null` when the chat was empty. */
  previous_id: chatMessageIdSchema.nullable(),
})

export type PostedChatMessage = z.infer<typeof postedChatMessageSchema>

export const chatMessagePostResponseSchema = postedChatMessageSchema

export type ChatMessagePostResponse = z.infer<typeof chatMessagePostResponseSchema>

/**
 * `rate_limited` when the client used up its `write` budget, `chat_too_fast` when the player sent
 * too many messages, posted or not.
 */
export const chatPostRefusedErrorSchema = apiErrorSchema([
  RATE_LIMITED_ERROR_CODE,
  CHAT_TOO_FAST_ERROR_CODE,
])

const chatBanDetailSchema = z.strictObject({
  message: z.string(),
  /** Until the player may post again, rounded up. */
  retry_after_seconds: z.int().positive(),
})

export type ChatBanDetail = z.infer<typeof chatBanDetailSchema>

/** The text does not belong in the chat, and the player is now banned for the time in `details`. */
const chatMessageRefusedErrorSchema = apiErrorWithDetailsSchema(
  CHAT_MESSAGE_REFUSED_ERROR_CODE,
  chatBanDetailSchema,
)

/** The player is banned from posting, and the text was not checked. */
const chatBannedErrorSchema = apiErrorWithDetailsSchema(CHAT_BANNED_ERROR_CODE, chatBanDetailSchema)

const chatSuspensionDetailSchema = z.strictObject({
  message: z.string(),
  /** `null` when it does not end by itself. */
  until: isoDateTimeSchema.nullable(),
})

export type ChatSuspensionDetail = z.infer<typeof chatSuspensionDetailSchema>

/** The publisher stopped the player from posting, after a report. The text was not checked. */
const chatSuspendedErrorSchema = apiErrorWithDetailsSchema(
  CHAT_SUSPENDED_ERROR_CODE,
  chatSuspensionDetailSchema,
)

export const chatPostConflictErrorSchema = z.union([
  chatMessageRefusedErrorSchema,
  chatBannedErrorSchema,
  chatSuspendedErrorSchema,
])

/** The text could not be checked, so it was not posted. */
const chatCheckUnavailableErrorSchema = apiErrorSchema([CHAT_CHECK_UNAVAILABLE_ERROR_CODE])

export const CHAT_REPORT_REASONS = ['abuse', 'sexual', 'spam', 'other'] as const

export type ChatReportReason = (typeof CHAT_REPORT_REASONS)[number]

const chatMessageParamsSchema = z.object({ messageId: queryIntegerSchema })

const chatReportRequestSchema = z.strictObject({ reason: z.enum(CHAT_REPORT_REASONS) })

const blockedPlayerParamsSchema = z.object({ playerId: requestUuidSchema })

const blockedPlayersResponseSchema = z.strictObject({ blocked_players: blockedPlayersSchema })

export const chatRoutes = {
  listMessages: {
    method: 'GET',
    path: '/v1/chat/messages',
    summary: 'Read a page of the world chat: the newest messages, or those before or after one.',
    query: chatMessagesQuerySchema,
    responses: {
      200: chatMessagesResponseSchema,
      400: invalidPayloadErrorSchema,
      401: unauthorizedErrorSchema,
    },
  },
  postMessage: {
    method: 'POST',
    path: '/v1/chat/messages',
    summary: 'Post a message to the world chat, once its text is checked.',
    body: chatMessagePostRequestSchema,
    rateLimit: 'write',
    responses: {
      200: chatMessagePostResponseSchema,
      400: invalidPayloadErrorSchema,
      401: unauthorizedErrorSchema,
      409: chatPostConflictErrorSchema,
      429: chatPostRefusedErrorSchema,
      503: chatCheckUnavailableErrorSchema,
    },
  },
  reportMessage: {
    method: 'POST',
    path: '/v1/chat/messages/:messageId/reports',
    summary: 'Report a message of another player to the publisher, by email.',
    params: chatMessageParamsSchema,
    body: chatReportRequestSchema,
    rateLimit: 'report',
    responses: {
      200: z.strictObject({ ok: z.literal(true) }),
      400: invalidPayloadErrorSchema,
      401: unauthorizedErrorSchema,
      404: apiErrorSchema(['chat_message_not_found']),
      429: rateLimitedErrorSchema,
      503: apiErrorSchema(['email_unavailable']),
    },
  },
  blockPlayer: {
    method: 'PUT',
    path: '/v1/chat/blocks/:playerId',
    summary: 'Block a player, whose messages the client then hides.',
    params: blockedPlayerParamsSchema,
    rateLimit: 'write',
    responses: {
      200: blockedPlayersResponseSchema,
      400: invalidPayloadErrorSchema,
      401: unauthorizedErrorSchema,
      404: apiErrorSchema(['player_not_found']),
      429: rateLimitedErrorSchema,
    },
  },
  unblockPlayer: {
    method: 'DELETE',
    path: '/v1/chat/blocks/:playerId',
    summary: 'Unblock a player. It answers the same when they were not blocked.',
    params: blockedPlayerParamsSchema,
    rateLimit: 'write',
    responses: {
      200: blockedPlayersResponseSchema,
      400: invalidPayloadErrorSchema,
      401: unauthorizedErrorSchema,
      429: rateLimitedErrorSchema,
    },
  },
} as const satisfies Record<string, RouteContract>
