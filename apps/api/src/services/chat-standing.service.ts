import type { ChatBanDetail } from '@beltwork/contracts'
import { eq } from 'drizzle-orm'
import type { Tx } from '../db/client.js'
import { lockChatStanding, type LockedChatStanding } from '../db/row-locks.js'
import { chatStandings, players } from '../db/schema.js'
import { ApiError } from '../errors/api-error.js'
import type { AppServices } from '../types/api.js'

const MS_PER_SECOND = 1000
const MS_PER_DAY = 24 * 60 * 60 * MS_PER_SECOND

/**
 * Counts one message of a player against their pace limit, before its text is checked. Every
 * message that gets this far counts, whatever becomes of it; one refused here does not.
 *
 * @param services Database, clock and environment.
 * @param playerId The author.
 * @throws ApiError `chat_banned` during a ban, `chat_too_fast` when the player already sent
 *   `CHAT_POST_MAX` messages within the last `CHAT_POST_WINDOW_SECONDS`, `unauthorized` when the
 *   player does not exist any more.
 */
export async function admitChatAttempt(
  { db, clock, env }: Pick<AppServices, 'db' | 'clock' | 'env'>,
  playerId: string,
): Promise<void> {
  await db.transaction(async (tx) => {
    const standing = await lockStanding(tx, playerId)
    const now = clock.now()
    refuseBanned(standing.bannedUntil, now)

    const windowStart = now.getTime() - env.CHAT_POST_WINDOW_SECONDS * MS_PER_SECOND
    const recentAttempts = standing.recentAttempts.filter((at) => at.getTime() > windowStart)
    if (recentAttempts.length >= env.CHAT_POST_MAX) {
      throw new ApiError('chat_too_fast')
    }
    await tx
      .update(chatStandings)
      .set({ recentAttempts: [...recentAttempts, now] })
      .where(eq(chatStandings.playerId, playerId))
  })
}

/**
 * Bans a player from posting because the check refused their message: `CHAT_BAN_BASE_SECONDS` for
 * the first ban, twice the last one for each further ban, `CHAT_BAN_MAX_SECONDS` at most. A player
 * whose last ban ended `CHAT_BAN_FORGET_DAYS` ago starts at the first ban again.
 *
 * A player who is already banned sent this message before the ban, at the same time as the one that
 * caused it, so it does not lengthen the ban.
 *
 * @param services Database, clock and environment.
 * @param playerId The author.
 * @returns The time left of the ban, for the refusal.
 * @throws ApiError `unauthorized` when the player does not exist any more.
 */
export async function banFromChat(
  { db, clock, env }: Pick<AppServices, 'db' | 'clock' | 'env'>,
  playerId: string,
): Promise<ChatBanDetail> {
  return db.transaction(async (tx) => {
    const { bannedUntil: lastEnd, banCount } = await lockStanding(tx, playerId)
    const now = clock.now()
    const secondsLeft = banSecondsLeft(lastEnd, now)
    if (secondsLeft > 0) {
      return toBanDetail(secondsLeft)
    }

    const isForgotten =
      lastEnd !== null && now.getTime() >= lastEnd.getTime() + env.CHAT_BAN_FORGET_DAYS * MS_PER_DAY
    const previousBans = isForgotten ? 0 : banCount
    const seconds = Math.min(
      env.CHAT_BAN_BASE_SECONDS * 2 ** previousBans,
      env.CHAT_BAN_MAX_SECONDS,
    )
    const bannedUntil = new Date(now.getTime() + seconds * MS_PER_SECOND)
    await tx
      .update(chatStandings)
      .set({ banCount: previousBans + 1, bannedUntil })
      .where(eq(chatStandings.playerId, playerId))
    return toBanDetail(seconds)
  })
}

/**
 * Checks that a player may post, without locking their standing.
 *
 * @param tx Transaction that stores the message.
 * @param playerId The author.
 * @param now The time of the post.
 * @throws ApiError `chat_banned` during a ban.
 */
export async function requireNotBanned(tx: Tx, playerId: string, now: Date): Promise<void> {
  const [standing] = await tx
    .select({ bannedUntil: chatStandings.bannedUntil })
    .from(chatStandings)
    .where(eq(chatStandings.playerId, playerId))
  refuseBanned(standing?.bannedUntil ?? null, now)
}

/** Locks the standing of a player until the transaction ends, and creates it for a first message. */
async function lockStanding(tx: Tx, playerId: string): Promise<LockedChatStanding> {
  const existing = await lockChatStanding(tx, playerId)
  if (existing !== undefined) {
    return existing
  }

  const [player] = await tx.select({ id: players.id }).from(players).where(eq(players.id, playerId))
  if (player === undefined) {
    throw new ApiError('unauthorized')
  }
  await tx.insert(chatStandings).values({ playerId }).onConflictDoNothing()
  const created = await lockChatStanding(tx, playerId)
  if (created === undefined) {
    throw new Error('the chat standing was not inserted')
  }
  return created
}

/** Whole seconds until a ban ends, rounded up: 0 without a ban. */
function banSecondsLeft(bannedUntil: Date | null, now: Date): number {
  return bannedUntil === null
    ? 0
    : Math.max(0, Math.ceil((bannedUntil.getTime() - now.getTime()) / MS_PER_SECOND))
}

function refuseBanned(bannedUntil: Date | null, now: Date): void {
  const secondsLeft = banSecondsLeft(bannedUntil, now)
  if (secondsLeft > 0) {
    throw new ApiError('chat_banned', [toBanDetail(secondsLeft)])
  }
}

function toBanDetail(secondsLeft: number): ChatBanDetail {
  return {
    message: 'The player is banned from posting to the chat',
    retry_after_seconds: secondsLeft,
  }
}
