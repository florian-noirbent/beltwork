import type { BotState } from '@beltwork/bots'
import {
  and,
  asc,
  count,
  desc,
  eq,
  exists,
  gt,
  gte,
  isNull,
  lt,
  lte,
  ne,
  not,
  notInArray,
  or,
  sql,
} from 'drizzle-orm'
import type { Database } from '../db/client.js'
import {
  botActions,
  botAiCalls,
  botPlayers,
  botSessions,
  players,
  sessions,
  stations,
} from '../db/schema.js'
import type { PopulationState } from './bot-population.js'
import { withoutNullCharacters } from './storable-text.js'

/**
 * The SQL of the bots process over its own tables. Every function takes the instant it works at:
 * none reads a clock.
 */

const DAY_MS = 24 * 60 * 60 * 1000

export type RetirementReason = 'real_players_joined' | 'daily_replacement'

export type DueBot = {
  readonly playerId: string
  readonly displayName: string
  readonly profileId: string
  readonly chats: boolean
  readonly state: BotState
  readonly nextSessionAt: Date
  readonly nextSessionMinutes: number | null
}

const startOfUtcDay = (at: Date) => new Date(Math.floor(at.getTime() / DAY_MS) * DAY_MS)

function hasRunningSession(db: Database) {
  return exists(
    db
      .select({ one: sql`1` })
      .from(botSessions)
      .where(and(eq(botSessions.playerId, botPlayers.playerId), eq(botSessions.status, 'running'))),
  )
}

/**
 * Players without a row in `bot_players`, guests included, seen in the last 24 hours. The UTC day
 * would start every night at no player.
 */
export async function countRealActivePlayers(db: Database, now: Date): Promise<number> {
  const [row] = await db
    .select({ count: count() })
    .from(players)
    .leftJoin(botPlayers, eq(botPlayers.playerId, players.id))
    .where(
      and(isNull(botPlayers.playerId), gt(players.lastSeenAt, new Date(now.getTime() - DAY_MS))),
    )
  return row?.count ?? 0
}

export async function readPopulationState(db: Database, now: Date): Promise<PopulationState> {
  const activeBots = await db.$count(botPlayers, eq(botPlayers.status, 'active'))
  const [replaced] = await db
    .select({ at: botPlayers.retiredAt })
    .from(botPlayers)
    .where(eq(botPlayers.retiredReason, 'daily_replacement' satisfies RetirementReason))
    .orderBy(desc(botPlayers.retiredAt))
    .limit(1)
  const [oldest] = await db
    .select({ at: botPlayers.createdAt })
    .from(botPlayers)
    .where(eq(botPlayers.status, 'active'))
    .orderBy(asc(botPlayers.createdAt))
    .limit(1)
  return {
    now,
    realActivePlayers: await countRealActivePlayers(db, now),
    activeBots,
    lastReplacementAt: replaced?.at ?? oldest?.at ?? null,
  }
}

export async function countActiveBotsByProfile(db: Database): Promise<Map<string, number>> {
  const rows = await db
    .select({ profileId: botPlayers.profileId, count: count() })
    .from(botPlayers)
    .where(eq(botPlayers.status, 'active'))
    .groupBy(botPlayers.profileId)
  return new Map(rows.map((row) => [row.profileId, row.count]))
}

export async function findBotsWithoutProfile(
  db: Database,
  profileIds: readonly string[],
): Promise<string[]> {
  const rows = await db
    .select({ playerId: botPlayers.playerId })
    .from(botPlayers)
    .where(and(eq(botPlayers.status, 'active'), notInArray(botPlayers.profileId, [...profileIds])))
  return rows.map((row) => row.playerId)
}

/** A crash cut their creation short. */
export async function findBotsWithoutStation(db: Database): Promise<string[]> {
  const rows = await db
    .select({ playerId: botPlayers.playerId })
    .from(botPlayers)
    .leftJoin(stations, eq(stations.playerId, botPlayers.playerId))
    .where(and(eq(botPlayers.status, 'active'), isNull(stations.id)))
  return rows.map((row) => row.playerId)
}

/** Active bots with no session in progress. A later run can draw a bot that is in one. */
export async function findRetirableBots(db: Database, createdBefore?: Date): Promise<string[]> {
  const rows = await db
    .select({ playerId: botPlayers.playerId })
    .from(botPlayers)
    .where(
      and(
        eq(botPlayers.status, 'active'),
        not(hasRunningSession(db)),
        createdBefore && lt(botPlayers.createdAt, createdBefore),
      ),
    )
  return rows.map((row) => row.playerId)
}

/**
 * Also revokes its sessions. The rows of the bot stay, so it is still told apart from the real
 * players.
 */
export function retireBot(
  db: Database,
  playerId: string,
  reason: RetirementReason,
  now: Date,
): Promise<boolean> {
  return db.transaction(async (tx) => {
    const retired = await tx
      .update(botPlayers)
      .set({
        status: 'retired',
        retiredAt: now,
        retiredReason: reason,
        nextSessionAt: null,
        nextSessionMinutes: null,
      })
      .where(
        and(
          eq(botPlayers.playerId, playerId),
          eq(botPlayers.status, 'active'),
          not(hasRunningSession(db)),
        ),
      )
      .returning({ playerId: botPlayers.playerId })
    if (retired.length === 0) {
      return false
    }
    await tx
      .update(sessions)
      .set({ revokedAt: now })
      .where(and(eq(sessions.playerId, playerId), isNull(sessions.revokedAt)))
    return true
  })
}

export function findOverdueBots(
  db: Database,
  dueBefore: Date,
): Promise<{ playerId: string; profileId: string }[]> {
  return db
    .select({ playerId: botPlayers.playerId, profileId: botPlayers.profileId })
    .from(botPlayers)
    .where(
      and(
        eq(botPlayers.status, 'active'),
        or(isNull(botPlayers.nextSessionAt), lt(botPlayers.nextSessionAt, dueBefore)),
      ),
    )
}

export async function saveNextSession(
  db: Database,
  playerId: string,
  next: { readonly startsAt: Date; readonly minutes: number },
): Promise<void> {
  await db
    .update(botPlayers)
    .set({ nextSessionAt: next.startsAt, nextSessionMinutes: next.minutes })
    .where(and(eq(botPlayers.playerId, playerId), eq(botPlayers.status, 'active')))
}

export async function saveProfile(
  db: Database,
  playerId: string,
  profileId: string,
): Promise<void> {
  await db.update(botPlayers).set({ profileId }).where(eq(botPlayers.playerId, playerId))
}

/** The longest due first. */
export async function findDueBots(db: Database, now: Date, limit: number): Promise<DueBot[]> {
  const rows = await db
    .select({
      playerId: botPlayers.playerId,
      displayName: players.displayName,
      profileId: botPlayers.profileId,
      chats: botPlayers.chats,
      character: botPlayers.character,
      memory: botPlayers.memory,
      strategy: botPlayers.strategy,
      lastChatMessageId: botPlayers.lastChatMessageId,
      nextSessionAt: sql<Date>`${botPlayers.nextSessionAt}`.mapWith(botPlayers.nextSessionAt),
      nextSessionMinutes: botPlayers.nextSessionMinutes,
    })
    .from(botPlayers)
    .innerJoin(players, eq(players.id, botPlayers.playerId))
    .innerJoin(stations, eq(stations.playerId, botPlayers.playerId))
    .where(
      and(
        eq(botPlayers.status, 'active'),
        lte(botPlayers.nextSessionAt, now),
        not(hasRunningSession(db)),
      ),
    )
    .orderBy(asc(botPlayers.nextSessionAt))
    .limit(limit)
  return rows.map(({ character, memory, strategy, lastChatMessageId, ...bot }) => ({
    ...bot,
    state: { character, memory, strategy, lastChatMessageId },
  }))
}

export async function countSessionsOfDay(
  db: Database,
  playerId: string,
  at: Date,
): Promise<number> {
  const [row] = await db
    .select({ count: count() })
    .from(botSessions)
    .where(and(eq(botSessions.playerId, playerId), gte(botSessions.startedAt, startOfUtcDay(at))))
  return row?.count ?? 0
}

type SessionClaim = {
  readonly bot: Pick<DueBot, 'playerId' | 'nextSessionAt'>
  readonly startedAt: Date
  readonly plannedEndAt: Date
  /** Stored now, so that a crash loses no plan. */
  readonly next: { readonly startsAt: Date; readonly minutes: number }
}

/**
 * Moves the bot's next session on only while it is still the one that was read, so two processes
 * can never both start the same session.
 */
export function claimSession(db: Database, claim: SessionClaim): Promise<string | null> {
  return db.transaction(async (tx) => {
    const claimed = await tx
      .update(botPlayers)
      .set({ nextSessionAt: claim.next.startsAt, nextSessionMinutes: claim.next.minutes })
      .where(
        and(
          eq(botPlayers.playerId, claim.bot.playerId),
          eq(botPlayers.status, 'active'),
          // A `Date` does not hold the microseconds that a hand-written row can.
          sql`date_trunc('milliseconds', ${botPlayers.nextSessionAt}) = ${claim.bot.nextSessionAt}`,
        ),
      )
      .returning({ playerId: botPlayers.playerId })
    if (claimed.length === 0) {
      return null
    }
    const [session] = await tx
      .insert(botSessions)
      .values({
        playerId: claim.bot.playerId,
        startedAt: claim.startedAt,
        plannedEndAt: claim.plannedEndAt,
      })
      .returning({ id: botSessions.id })
    return session.id
  })
}

export async function saveBotState(db: Database, playerId: string, state: BotState): Promise<void> {
  await db
    .update(botPlayers)
    .set({
      character: withoutNullCharacters(state.character),
      memory: withoutNullCharacters(state.memory),
      strategy: withoutNullCharacters(state.strategy ?? null),
      lastChatMessageId: state.lastChatMessageId,
    })
    .where(eq(botPlayers.playerId, playerId))
}

export async function finishSession(
  db: Database,
  sessionId: string,
  end: {
    readonly status: 'completed' | 'interrupted' | 'failed'
    readonly at: Date
    readonly error: string | null
  },
): Promise<void> {
  await db
    .update(botSessions)
    .set({
      status: end.status,
      endedAt: end.at,
      error: end.error === null ? null : withoutNullCharacters(end.error),
    })
    .where(eq(botSessions.id, sessionId))
}

/** Marks the sessions that a crashed process left `running`. Only the leader may call it. */
export async function interruptAbandonedSessions(
  db: Database,
  ownSessionIds: readonly string[],
  now: Date,
): Promise<number> {
  const marked = await db
    .update(botSessions)
    .set({
      status: 'interrupted',
      endedAt: sql`least(${botSessions.plannedEndAt}, ${now}::timestamptz)`,
    })
    .where(
      and(
        eq(botSessions.status, 'running'),
        ownSessionIds.length === 0 ? undefined : notInArray(botSessions.id, [...ownSessionIds]),
      ),
    )
    .returning({ id: botSessions.id })
  return marked.length
}

export async function countAiCallsOfDay(db: Database, at: Date): Promise<number> {
  const [row] = await db
    .select({ count: count() })
    .from(botAiCalls)
    // A `budget` record is a call that was not made.
    .where(and(gte(botAiCalls.startedAt, startOfUtcDay(at)), ne(botAiCalls.status, 'budget')))
  return row?.count ?? 0
}

/** With their actions and calls. */
export async function deleteSessionsBefore(db: Database, before: Date): Promise<number> {
  const deleted = await db
    .delete(botSessions)
    .where(and(lt(botSessions.startedAt, before), ne(botSessions.status, 'running')))
    .returning({ id: botSessions.id })
  return deleted.length
}

type NewBotAction = typeof botActions.$inferInsert
type NewBotAiCall = typeof botAiCalls.$inferInsert

export async function insertBotAction(db: Database, row: NewBotAction): Promise<void> {
  await db.insert(botActions).values(row)
}

export async function insertBotAiCall(db: Database, row: NewBotAiCall): Promise<void> {
  await db.insert(botAiCalls).values(row)
}

/** Whatever its case. */
export async function isNameTaken(db: Pick<Database, 'select'>, name: string): Promise<boolean> {
  const rows = await db
    .select({ id: players.id })
    .from(players)
    .where(eq(sql`lower(${players.displayName})`, name.toLowerCase()))
    .limit(1)
  return rows.length > 0
}
