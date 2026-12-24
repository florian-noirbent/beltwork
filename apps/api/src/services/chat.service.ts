import {
  CHAT_PAGE_DEFAULT_SIZE,
  type ChatMessage,
  type ChatMessagePostResponse,
  type ChatMessagesQuery,
  type ChatMessagesResponse,
} from '@beltwork/contracts'
import { and, asc, desc, eq, gt, lt } from 'drizzle-orm'
import { AdvisoryLockKey, advisoryTransactionLock } from '../db/advisory-locks.js'
import { chatMessages, players } from '../db/schema.js'
import { ApiError } from '../errors/api-error.js'
import { notifyLiveUpdate, type SharedChatMessage } from '../infra/live-update-channel.js'
import type { AppServices } from '../types/api.js'
import { admitChatAttempt, banFromChat, requireNotBanned } from './chat-standing.service.js'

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
 * Every attempt counts against the player's pace limit before `chatModerator` checks the text, since
 * a check costs money, and a banned player is refused without one. A text that the check refuses
 * bans its author for a while (`chat-standing.service.ts`); a check that fails does not.
 *
 * The check runs outside any transaction, so that a slow one holds neither a lock nor a connection.
 * The ban is read again when the message is stored, because another message of the player may have
 * been refused meanwhile. Messages are stored one at a time (`AdvisoryLockKey.chatPost`).
 *
 * @param services Database, clock, environment and chat moderator.
 * @param playerId The author.
 * @param body The text, normalized by `chatMessageBodySchema`.
 * @returns The message as stored, and the id of the one before it.
 * @throws ApiError `chat_banned` during a ban, `chat_too_fast` over the pace limit,
 *   `chat_message_refused` when the check refuses the text, `chat_check_unavailable` when it could
 *   not be checked, `unauthorized` when the player was deleted since the request was authenticated.
 */
export async function postChatMessage(
  services: Pick<AppServices, 'db' | 'clock' | 'env' | 'chatModerator'>,
  playerId: string,
  body: string,
): Promise<ChatMessagePostResponse> {
  await admitChatAttempt(services, playerId)

  const verdict = await services.chatModerator.review(body)
  if (verdict === 'refused') {
    throw new ApiError('chat_message_refused', [await banFromChat(services, playerId)])
  }
  if (verdict === 'unavailable') {
    throw new ApiError('chat_check_unavailable')
  }

  return services.db.transaction(async (tx) => {
    await tx.execute(advisoryTransactionLock(AdvisoryLockKey.chatPost))
    const sentAt = services.clock.now()

    await requireNotBanned(tx, playerId, sentAt)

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
