import type { ChatBanDetail, ChatSuspensionDays } from '@beltwork/contracts'
import { eq } from 'drizzle-orm'
import type { Tx } from '../db/client.js'
import { keySharePlayer, lockChatStanding, type LockedChatStanding } from '../db/row-locks.js'
import { chatStandings } from '../db/schema.js'
import { ApiError } from '../errors/api-error.js'
import type { AppServices } from '../types/api.js'

const MS_PER_SECOND = 1000
const MS_PER_DAY = 24 * 60 * 60 * MS_PER_SECOND

/**
 * Every message that gets this far counts, whatever becomes of it; one refused here does not.
 *
 * @throws ApiError `chat_suspended`, `chat_banned`, `chat_too_fast`, or `unauthorized` when the player does not exist
 * any more.
 */
export async function admitChatAttempt(
  { db, clock, env }: Pick<AppServices, 'db' | 'clock' | 'env'>,
  playerId: string,
): Promise<void> {
  await db.transaction(async (tx) => {
    const standing = await lockStanding(tx, playerId)
    const now = clock.now()
    refuseBanned(standing, now)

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
 * Each further ban is twice the last one, up to `CHAT_BAN_MAX_SECONDS`, until
 * `CHAT_BAN_FORGET_DAYS` have passed since the last ban ended. A player who is already banned sent
 * this message at the same time as the one that caused the ban, so it does not lengthen it.
 *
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
 * Does not lock the standing.
 *
 * @throws ApiError `chat_banned` during a ban, `chat_suspended` during a suspension.
 */
export async function requireNotBanned(tx: Tx, playerId: string, now: Date): Promise<void> {
  const [standing] = await tx
    .select({
      bannedUntil: chatStandings.bannedUntil,
      suspendedAt: chatStandings.suspendedAt,
      suspendedUntil: chatStandings.suspendedUntil,
    })
    .from(chatStandings)
    .where(eq(chatStandings.playerId, playerId))
  if (standing !== undefined) {
    refuseBanned(standing, now)
  }
}

/** Replaces a running suspension. `null` days last until `liftChatSuspension`. */
export async function suspendFromChat(
  tx: Tx,
  playerId: string,
  days: ChatSuspensionDays,
  now: Date,
): Promise<void> {
  await lockStanding(tx, playerId)
  await tx
    .update(chatStandings)
    .set({
      suspendedAt: now,
      suspendedUntil: days === null ? null : new Date(now.getTime() + days * MS_PER_DAY),
    })
    .where(eq(chatStandings.playerId, playerId))
}

/** A ban of the automated check stays. */
export async function liftChatSuspension(tx: Tx, playerId: string): Promise<void> {
  await tx
    .update(chatStandings)
    .set({ suspendedAt: null, suspendedUntil: null })
    .where(eq(chatStandings.playerId, playerId))
}

type SuspensionDates = Pick<LockedChatStanding, 'suspendedAt' | 'suspendedUntil'>

/** `null` for a player who is not suspended. */
export function runningSuspension(
  { suspendedAt, suspendedUntil }: SuspensionDates,
  now: Date,
): { until: string | null } | null {
  if (suspendedAt === null || (suspendedUntil !== null && suspendedUntil <= now)) {
    return null
  }
  return { until: suspendedUntil?.toISOString() ?? null }
}

/** Creates it for a first message. The lock is held until the transaction ends. */
async function lockStanding(tx: Tx, playerId: string): Promise<LockedChatStanding> {
  const existing = await lockChatStanding(tx, playerId)
  if (existing !== undefined) {
    return existing
  }

  if (!(await keySharePlayer(tx, playerId))) {
    throw new ApiError('unauthorized')
  }
  await tx.insert(chatStandings).values({ playerId }).onConflictDoNothing()
  const created = await lockChatStanding(tx, playerId)
  if (created === undefined) {
    throw new Error('the chat standing was not inserted')
  }
  return created
}

function banSecondsLeft(bannedUntil: Date | null, now: Date): number {
  return bannedUntil === null
    ? 0
    : Math.max(0, Math.ceil((bannedUntil.getTime() - now.getTime()) / MS_PER_SECOND))
}

function refuseBanned(
  standing: SuspensionDates & Pick<LockedChatStanding, 'bannedUntil'>,
  now: Date,
): void {
  const suspension = runningSuspension(standing, now)
  if (suspension !== null) {
    const message = 'The publisher stopped the player from posting to the chat'
    throw new ApiError('chat_suspended', [{ message, ...suspension }])
  }
  const secondsLeft = banSecondsLeft(standing.bannedUntil, now)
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
