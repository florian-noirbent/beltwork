import type { BlockedPlayer } from '@beltwork/contracts'
import { and, desc, eq } from 'drizzle-orm'
import { keySharePlayer } from '../db/row-locks.js'
import { chatBlocks, chatMessages } from '../db/schema.js'
import { ApiError } from '../errors/api-error.js'
import type { AppServices } from '../types/api.js'

/** The last one blocked first. */
export async function listBlockedPlayers(
  db: Pick<AppServices['db'], 'select'>,
  playerId: string,
): Promise<BlockedPlayer[]> {
  return db
    .select({ player_id: chatBlocks.blockedPlayerId, display_name: chatBlocks.blockedName })
    .from(chatBlocks)
    .where(eq(chatBlocks.playerId, playerId))
    .orderBy(desc(chatBlocks.blockedAt), chatBlocks.blockedPlayerId)
}

/**
 * Blocks an author of the chat, also one who was deleted since. The blocked player is not told.
 *
 * @throws ApiError `player_not_found` for the player themselves, and for one without a message.
 */
export async function blockPlayer(
  { db, clock }: Pick<AppServices, 'db' | 'clock'>,
  playerId: string,
  blockedPlayerId: string,
): Promise<BlockedPlayer[]> {
  return db.transaction(async (tx) => {
    if (!(await keySharePlayer(tx, playerId))) {
      throw new ApiError('unauthorized')
    }
    const [message] = await tx
      .select({ authorName: chatMessages.authorName })
      .from(chatMessages)
      .where(eq(chatMessages.playerId, blockedPlayerId))
      .orderBy(desc(chatMessages.sentAt))
      .limit(1)
    if (message === undefined || blockedPlayerId === playerId) {
      throw new ApiError('player_not_found')
    }
    await tx
      .insert(chatBlocks)
      .values({
        playerId,
        blockedPlayerId,
        blockedName: message.authorName,
        blockedAt: clock.now(),
      })
      .onConflictDoNothing()
    return listBlockedPlayers(tx, playerId)
  })
}

export async function unblockPlayer(
  { db }: Pick<AppServices, 'db'>,
  playerId: string,
  blockedPlayerId: string,
): Promise<BlockedPlayer[]> {
  await db
    .delete(chatBlocks)
    .where(and(eq(chatBlocks.playerId, playerId), eq(chatBlocks.blockedPlayerId, blockedPlayerId)))
  return listBlockedPlayers(db, playerId)
}
