import {
  CHAT_PAGE_DEFAULT_SIZE,
  type ChatMessage,
  type ChatMessagePostResponse,
  type ChatMessagesQuery,
  type ChatMessagesResponse,
} from '@beltwork/contracts'
import { and, asc, count, desc, eq, gt, lt } from 'drizzle-orm'
import { AdvisoryLockKey, advisoryTransactionLock } from '../db/advisory-locks.js'
import type { Database, Tx } from '../db/client.js'
import { chatMessages, players } from '../db/schema.js'
import { ApiError } from '../errors/api-error.js'
import { notifyLiveUpdate, type SharedChatMessage } from '../infra/live-update-channel.js'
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
 * name, and sends it to the live update streams (ADR-0014).
 *
 * Posts run one at a time (`AdvisoryLockKey.chatPost`). A player who already posted `CHAT_POST_MAX`
 * messages within the last `CHAT_POST_WINDOW_SECONDS` is refused, whichever address they post from.
 *
 * `chatModerator` checks the text first, before the transaction, so that a slow check holds neither
 * the lock nor a connection. A player over the pace limit is refused before the check, which costs
 * money, and the limit is read again under the lock, where simultaneous posts cannot pass it.
 *
 * @param services Database, clock, environment and chat moderator.
 * @param playerId The author.
 * @param body The text, normalized by `chatMessageBodySchema`.
 * @returns The message as stored, and the id of the one before it.
 * @throws ApiError `chat_too_fast` over the pace limit, `chat_message_refused` when the check
 *   refuses the text, `chat_check_unavailable` when it could not be checked, `unauthorized` when the player was deleted
 *   since the request was authenticated.
 */
export async function postChatMessage(
  services: Pick<AppServices, 'db' | 'clock' | 'env' | 'chatModerator'>,
  playerId: string,
  body: string,
): Promise<ChatMessagePostResponse> {
  await requirePaceLeft(services, services.db, playerId, services.clock.now())
  await requireAcceptableText(services, body)

  return services.db.transaction(async (tx) => {
    await tx.execute(advisoryTransactionLock(AdvisoryLockKey.chatPost))
    const sentAt = services.clock.now()

    await requirePaceLeft(services, tx, playerId, sentAt)

    const [author] = await tx
      .select({ displayName: players.displayName })
      .from(players)
      .where(eq(players.id, playerId))
    if (author === undefined) {
      throw new ApiError('unauthorized')
    }

    // The lock keeps another post from coming between this message and the new one.
    const [previous] = await tx
      .select({ id: chatMessages.id })
      .from(chatMessages)
      .orderBy(desc(chatMessages.id))
      .limit(1)
    const previousId = previous?.id ?? null

    const [row] = await tx
      .insert(chatMessages)
      .values({ playerId, authorName: author.displayName, body, sentAt })
      .returning()
    if (row === undefined) {
      throw new Error('the chat message was not inserted')
    }
    await notifyLiveUpdate(tx, {
      kind: 'chat',
      authorId: playerId,
      message: toSharedChatMessage(row),
      previousId,
    })
    return { message: toChatMessage(row, playerId), previous_id: previousId }
  })
}

/** Throws `chat_too_fast` when the player used up their messages of the window that ends at `at`. */
async function requirePaceLeft(
  { env }: Pick<AppServices, 'env'>,
  database: Database | Tx,
  playerId: string,
  at: Date,
): Promise<void> {
  const windowStart = new Date(at.getTime() - env.CHAT_POST_WINDOW_SECONDS * MS_PER_SECOND)
  const [recent] = await database
    .select({ posted: count() })
    .from(chatMessages)
    .where(and(eq(chatMessages.playerId, playerId), gt(chatMessages.sentAt, windowStart)))
  if ((recent?.posted ?? 0) >= env.CHAT_POST_MAX) {
    throw new ApiError('chat_too_fast')
  }
}

/** Throws the error of the moderator's verdict unless it allows the text. */
async function requireAcceptableText(
  { chatModerator }: Pick<AppServices, 'chatModerator'>,
  text: string,
): Promise<void> {
  const verdict = await chatModerator.review(text)
  if (verdict === 'refused') {
    throw new ApiError('chat_message_refused')
  }
  if (verdict === 'unavailable') {
    throw new ApiError('chat_check_unavailable')
  }
}

function toSharedChatMessage(row: ChatMessageRow): SharedChatMessage {
  return {
    id: row.id,
    author_name: row.authorName,
    body: row.body,
    sent_at: row.sentAt.toISOString(),
  }
}

function toChatMessage(row: ChatMessageRow, viewerId: string): ChatMessage {
  return { ...toSharedChatMessage(row), is_own: row.playerId === viewerId }
}
