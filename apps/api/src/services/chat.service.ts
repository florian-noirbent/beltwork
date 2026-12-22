import {
  CHAT_PAGE_DEFAULT_SIZE,
  type ChatMessage,
  type ChatMessagePostResponse,
  type ChatMessagesQuery,
  type ChatMessagesResponse,
} from '@beltwork/contracts'
import { and, asc, count, desc, eq, gt, lt } from 'drizzle-orm'
import { AdvisoryLockKey, advisoryTransactionLock } from '../db/advisory-locks.js'
import { chatMessages, players } from '../db/schema.js'
import { ApiError } from '../errors/api-error.js'
import { notifyLiveUpdate } from '../infra/live-update-channel.js'
import type { AppServices } from '../types/api.js'

const MS_PER_SECOND = 1000

type ChatMessageRow = typeof chatMessages.$inferSelect

/**
 * `GET /v1/chat/messages`: a page of the world chat, oldest message first.
 *
 * @param services Database.
 * @param viewerId The player who reads, for `is_own`.
 * @param query The page: before a message, after one, or the newest when it names neither.
 * @returns The page, and whether more messages follow in its direction.
 */
export async function listChatMessages(
  services: Pick<AppServices, 'db'>,
  viewerId: string,
  { before, after, limit = CHAT_PAGE_DEFAULT_SIZE }: ChatMessagesQuery,
): Promise<ChatMessagesResponse> {
  const readsForward = after !== undefined
  const rows = await services.db
    .select()
    .from(chatMessages)
    .where(
      and(
        before === undefined ? undefined : lt(chatMessages.id, before),
        after === undefined ? undefined : gt(chatMessages.id, after),
      ),
    )
    .orderBy(readsForward ? asc(chatMessages.id) : desc(chatMessages.id))
    .limit(limit + 1)

  const page = rows.slice(0, limit)
  if (!readsForward) {
    page.reverse()
  }
  return {
    messages: page.map((row) => toChatMessage(row, viewerId)),
    has_more: rows.length > limit,
  }
}

/**
 * `POST /v1/chat/messages`: posts a message to the world chat under the player's current display
 * name, and announces it to the live update streams (ADR-0014).
 *
 * Posts run one at a time (`AdvisoryLockKey.chatPost`). A player who already posted `CHAT_POST_MAX`
 * messages within the last `CHAT_POST_WINDOW_SECONDS` is refused, whichever address they post from.
 *
 * @param services Database, clock and environment.
 * @param playerId The author.
 * @param body The text, normalized by `chatMessageBodySchema`.
 * @returns The message as stored.
 * @throws ApiError `chat_too_fast` over the pace limit, `unauthorized` when the player was deleted
 *   since the request was authenticated.
 */
export async function postChatMessage(
  services: Pick<AppServices, 'db' | 'clock' | 'env'>,
  playerId: string,
  body: string,
): Promise<ChatMessagePostResponse> {
  const { CHAT_POST_MAX, CHAT_POST_WINDOW_SECONDS } = services.env

  return services.db.transaction(async (tx) => {
    await tx.execute(advisoryTransactionLock(AdvisoryLockKey.chatPost))
    const sentAt = services.clock.now()

    const windowStart = new Date(sentAt.getTime() - CHAT_POST_WINDOW_SECONDS * MS_PER_SECOND)
    const [recent] = await tx
      .select({ posted: count() })
      .from(chatMessages)
      .where(and(eq(chatMessages.playerId, playerId), gt(chatMessages.sentAt, windowStart)))
    if ((recent?.posted ?? 0) >= CHAT_POST_MAX) {
      throw new ApiError('chat_too_fast')
    }

    const [author] = await tx
      .select({ displayName: players.displayName })
      .from(players)
      .where(eq(players.id, playerId))
    if (author === undefined) {
      throw new ApiError('unauthorized')
    }

    const [row] = await tx
      .insert(chatMessages)
      .values({ playerId, authorName: author.displayName, body, sentAt })
      .returning()
    if (row === undefined) {
      throw new Error('the chat message was not inserted')
    }
    await notifyLiveUpdate(tx, { kind: 'chat' })
    return { message: toChatMessage(row, playerId) }
  })
}

function toChatMessage(row: ChatMessageRow, viewerId: string): ChatMessage {
  return {
    id: row.id,
    author_name: row.authorName,
    body: row.body,
    sent_at: row.sentAt.toISOString(),
    is_own: row.playerId === viewerId,
  }
}
