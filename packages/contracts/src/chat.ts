import { z } from 'zod'
import { isoDateTimeSchema, singleQueryValueSchema } from './common.js'
import {
  apiErrorSchema,
  apiErrorWithDetailsSchema,
  CHAT_BANNED_ERROR_CODE,
  CHAT_CHECK_UNAVAILABLE_ERROR_CODE,
  CHAT_MESSAGE_REFUSED_ERROR_CODE,
  CHAT_TOO_FAST_ERROR_CODE,
  invalidPayloadErrorSchema,
  RATE_LIMITED_ERROR_CODE,
  unauthorizedErrorSchema,
} from './errors.js'
import type { RouteContract } from './route.js'

/**
 * The world chat: one conversation shared by every player. A message is plain text on one line,
 * and it names its author by display name only, like the net worth leaderboard.
 */

/** Longest message, in UTF-16 code units (what `String.length` and an input's `maxlength` count). */
export const CHAT_MESSAGE_MAX_LENGTH = 280

/** The most messages one `GET /v1/chat/messages` answers. */
export const CHAT_PAGE_MAX_SIZE = 100

/** Messages in a page when the request names no `limit`. */
export const CHAT_PAGE_DEFAULT_SIZE = 50

/** Runs of white space and control characters, line breaks included. */
const SPACES_AND_CONTROLS = /[\s\p{Cc}]+/gu

/** Characters that change the direction of the text around them, so of other players' messages. */
const DIRECTION_CONTROLS = /[\u202a-\u202e\u2066-\u2069]/gu

/** A character that shows something: a letter, a digit, punctuation or a symbol (an emoji). */
const VISIBLE_CHARACTER = /[\p{L}\p{N}\p{P}\p{S}]/u

/**
 * Turns what a player typed into the text of a message: every run of white space and control
 * characters becomes one space, direction controls are dropped and the ends are trimmed.
 *
 * @param text The typed text.
 * @returns The text to send, possibly empty.
 */
export function normalizeChatText(text: string): string {
  return text.replace(DIRECTION_CONTROLS, '').replace(SPACES_AND_CONTROLS, ' ').trim()
}

/**
 * The text of a message in a request, normalized with `normalizeChatText`: 1 to
 * `CHAT_MESSAGE_MAX_LENGTH` characters, at least one of them visible.
 */
export const chatMessageBodySchema = z
  .string()
  .transform(normalizeChatText)
  .pipe(
    z
      .string()
      .max(CHAT_MESSAGE_MAX_LENGTH)
      .regex(VISIBLE_CHARACTER, { message: 'Expected a message with visible text' }),
  )

/** The id of a message: a positive integer that grows with each message. */
export const chatMessageIdSchema = z.int().positive()

/** One message of the world chat. */
export const chatMessageSchema = z.strictObject({
  /** Greater than the id of every message posted before it. */
  id: chatMessageIdSchema,
  /** The author's display name when they posted. Two players may have the same name. */
  author_name: z.string(),
  /** Plain text on one line. */
  body: z.string(),
  sent_at: isoDateTimeSchema,
  /** Whether the caller wrote it. */
  is_own: z.boolean(),
})

export type ChatMessage = z.infer<typeof chatMessageSchema>

/** A positive integer in a query string, written in decimal digits. */
const queryIntegerSchema = singleQueryValueSchema
  .pipe(z.string().regex(/^\d{1,16}$/, { message: 'Expected a positive integer' }))
  .transform(Number)
  .pipe(z.int().positive())

/**
 * `GET /v1/chat/messages` query string. `before` and `after` are ids of messages and exclude each
 * other: `before` asks for the page that ends just before that message, `after` for the page that
 * starts just after it, and neither for the newest page. The message itself need not exist any more.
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

/** `GET /v1/chat/messages` body. */
export const chatMessagesResponseSchema = z.strictObject({
  /** Oldest first, whatever the direction of the request. */
  messages: z.array(chatMessageSchema).max(CHAT_PAGE_MAX_SIZE),
  /**
   * Whether more messages follow in the direction of the request: newer ones with `after`, older
   * ones otherwise.
   */
  has_more: z.boolean(),
})

export type ChatMessagesResponse = z.infer<typeof chatMessagesResponseSchema>

/** `POST /v1/chat/messages` body. */
export const chatMessagePostRequestSchema = z.strictObject({
  body: chatMessageBodySchema,
})

export type ChatMessagePostRequest = z.output<typeof chatMessagePostRequestSchema>

/**
 * A message that was just posted, and the one it follows. A client that holds the chat up to
 * `previous_id` appends `message` without a request; any other client missed something and reads
 * the messages after the last one it has.
 */
export const postedChatMessageSchema = z.strictObject({
  message: chatMessageSchema,
  /** The id of the message just before it, `null` when the chat was empty. */
  previous_id: chatMessageIdSchema.nullable(),
})

export type PostedChatMessage = z.infer<typeof postedChatMessageSchema>

/** `POST /v1/chat/messages` answer: the message as stored. */
export const chatMessagePostResponseSchema = postedChatMessageSchema

export type ChatMessagePostResponse = z.infer<typeof chatMessagePostResponseSchema>

/**
 * `POST /v1/chat/messages` body with status 429: the client used up its `write` rate-limit budget
 * (`rate_limited`, with a `retry-after` header), or the player already sent `CHAT_POST_MAX`
 * messages within `CHAT_POST_WINDOW_SECONDS`, posted or not (`chat_too_fast`).
 */
export const chatPostRefusedErrorSchema = apiErrorSchema([
  RATE_LIMITED_ERROR_CODE,
  CHAT_TOO_FAST_ERROR_CODE,
])

/** The one entry of `details` of a refusal that comes with a ban from posting. */
export const chatBanDetailSchema = z.strictObject({
  message: z.string(),
  /** Whole seconds until the player may post again, rounded up. */
  retry_after_seconds: z.int().positive(),
})

export type ChatBanDetail = z.infer<typeof chatBanDetailSchema>

/**
 * `409 chat_message_refused`: the text was checked and does not belong in the chat. The player is
 * now banned from posting, for the time in `details`.
 */
export const chatMessageRefusedErrorSchema = apiErrorWithDetailsSchema(
  CHAT_MESSAGE_REFUSED_ERROR_CODE,
  chatBanDetailSchema,
)

/** `409 chat_banned`: the player is banned from posting, and the text was not checked. */
export const chatBannedErrorSchema = apiErrorWithDetailsSchema(
  CHAT_BANNED_ERROR_CODE,
  chatBanDetailSchema,
)

/** `POST /v1/chat/messages` body with status 409. */
export const chatPostConflictErrorSchema = z.union([
  chatMessageRefusedErrorSchema,
  chatBannedErrorSchema,
])

/** `503 chat_check_unavailable`: the text could not be checked, so it was not posted. */
export const chatCheckUnavailableErrorSchema = apiErrorSchema([CHAT_CHECK_UNAVAILABLE_ERROR_CODE])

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
} as const satisfies Record<string, RouteContract>
