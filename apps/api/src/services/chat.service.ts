import {
  CHAT_PAGE_DEFAULT_SIZE,
  type ChatMessage,
  type ChatMessagePostResponse,
  type ChatMessagesQuery,
  type ChatMessagesResponse,
} from '@beltwork/contracts'
import { and, asc, desc, eq, gt, lt } from 'drizzle-orm'
import { AdvisoryLockKey, advisoryTransactionLock } from '../db/advisory-locks.js'
import { keySharePlayer } from '../db/row-locks.js'
import { chatMessages, players } from '../db/schema.js'
import { ApiError } from '../errors/api-error.js'
import { notifyLiveUpdate, type SharedChatMessage } from '../infra/live-update-channel.js'
import type { AppServices } from '../types/api.js'
import { listBlockedPlayers } from './chat-block.service.js'
import { admitChatAttempt, banFromChat, requireNotBanned } from './chat-standing.service.js'

type ChatMessageRow = typeof chatMessages.$inferSelect

export async function listChatMessages(
  services: Pick<AppServices, 'db'>,
  viewerId: string,
  { before, after, limit = CHAT_PAGE_DEFAULT_SIZE }: ChatMessagesQuery,
): Promise<ChatMessagesResponse> {
  const readsForward = after !== undefined
  const pageQuery = services.db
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
  const [rows, blockedPlayers] = await Promise.all([
    pageQuery,
    listBlockedPlayers(services.db, viewerId),
  ])

  const page = rows.slice(0, limit)
  if (!readsForward) {
    page.reverse()
  }
  return {
    messages: page.map((row) => toChatMessage(row, viewerId)),
    has_more: rows.length > limit,
    blocked_players: blockedPlayers,
  }
}

/**
 * Every attempt counts against the player's pace limit before the moderator checks the text, since a
 * check costs money. A refused text bans its author for a while; a check that fails does not.
 *
 * The check runs outside any transaction, so that a slow one holds neither a lock nor a connection.
 * The ban is read again when the message is stored, because another message of the player may have
 * been refused meanwhile. Messages are stored one at a time (`AdvisoryLockKey.chatPost`).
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

    // Until the end, so that the deletion of the account finds the message, or this finds no player.
    if (!(await keySharePlayer(tx, playerId))) {
      throw new ApiError('unauthorized')
    }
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
  return { ...toSharedChatMessage(row), author_id: row.playerId, is_own: row.playerId === viewerId }
}
