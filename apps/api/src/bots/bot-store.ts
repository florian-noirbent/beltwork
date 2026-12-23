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
 * The SQL of the bots process over its own tables (`docs/database.md`, `bot_players`). Every
 * function takes the instant it works at: none reads a clock.
 */

const HOUR_MS = 60 * 60 * 1000
const DAY_MS = 24 * HOUR_MS

/** Why a bot retired (`bot_players.retired_reason`). */
export type RetirementReason = 'real_players_joined' | 'daily_replacement'

/** An active bot whose session is due. */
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

/** The condition that a bot has a session in progress. */
function hasRunningSession(db: Database) {
  return exists(
    db
      .select({ one: sql`1` })
      .from(botSessions)
      .where(and(eq(botSessions.playerId, botPlayers.playerId), eq(botSessions.status, 'running'))),
  )
}

/**
 * Counts the real players active in the last 24 hours: the players without a row in
 * `bot_players`, guests included, whose `last_seen_at` lies after `now` less 24 hours. That column
 * lags a player's last request by at most `LAST_SEEN_THROTTLE_SECONDS`. A rolling day is read
 * rather than the UTC day, which would start every night at no player.
 *
 * @param db Database.
 * @param now The present.
 * @returns The number of players.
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

/**
 * Reads what the population plan depends on (`planPopulation`).
 *
 * @param db Database.
 * @param now The present.
 * @returns The state of the population.
 */
export async function readPopulationState(db: Database, now: Date): Promise<PopulationState> {
  const hourAgo = new Date(now.getTime() - HOUR_MS)
  const [row] = await db
    .select({
      active: sql<number>`count(*) filter (where ${botPlayers.status} = 'active')::integer`,
      created: sql<number>`count(*) filter (where ${gt(botPlayers.createdAt, hourAgo)})::integer`,
      retired: sql<number>`count(*) filter (where ${gt(botPlayers.retiredAt, hourAgo)})::integer`,
    })
    .from(botPlayers)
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
    activeBots: row?.active ?? 0,
    createdLastHour: row?.created ?? 0,
    retiredLastHour: row?.retired ?? 0,
    lastReplacementAt: replaced?.at ?? oldest?.at ?? null,
  }
}

/** Counts the active bots of each profile that has any. */
export async function countActiveBotsByProfile(db: Database): Promise<Map<string, number>> {
  const rows = await db
    .select({ profileId: botPlayers.profileId, count: count() })
    .from(botPlayers)
    .where(eq(botPlayers.status, 'active'))
    .groupBy(botPlayers.profileId)
  return new Map(rows.map((row) => [row.profileId, row.count]))
}

/** Lists the active bots whose profile is not one of the given ones. */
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

/** Lists the active bots without a station: a crash cut their creation short. */
export async function findBotsWithoutStation(db: Database): Promise<string[]> {
  const rows = await db
    .select({ playerId: botPlayers.playerId })
    .from(botPlayers)
    .leftJoin(stations, eq(stations.playerId, botPlayers.playerId))
    .where(and(eq(botPlayers.status, 'active'), isNull(stations.id)))
  return rows.map((row) => row.playerId)
}

/**
 * Lists the bots that may retire now: active, with no session in progress. A bot in a session can
 * be drawn by a later run, once the session is over.
 *
 * @param db Database.
 * @param createdBefore Only bots created before this instant, when given.
 * @returns Their player ids.
 */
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
 * Retires a bot and revokes its sessions, in one transaction. Its station and its row in
 * `bot_players` stay, so it is still told apart from the real players.
 *
 * @param db Database.
 * @param playerId The bot.
 * @param reason Why.
 * @param now The present.
 * @returns `false` when it was retired already or is in a session.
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

/**
 * Lists the active bots whose next session was due before an instant, or that have none planned.
 *
 * @param db Database.
 * @param dueBefore The instant.
 * @returns Their ids and profiles.
 */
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

/** Stores the plan of a bot's next session. */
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

/** Gives a bot another profile. */
export async function saveProfile(
  db: Database,
  playerId: string,
  profileId: string,
): Promise<void> {
  await db.update(botPlayers).set({ profileId }).where(eq(botPlayers.playerId, playerId))
}

/**
 * Lists the active bots with a station whose session is due and not running, the longest due first.
 *
 * @param db Database.
 * @param now The present.
 * @param limit Most bots to return.
 * @returns What their sessions need.
 */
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

/** Counts the sessions a bot has started on the UTC day of an instant. */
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

/** What `claimSession` writes. */
export type SessionClaim = {
  readonly bot: Pick<DueBot, 'playerId' | 'nextSessionAt'>
  readonly startedAt: Date
  readonly plannedEndAt: Date
  /** The session after this one, stored now so that a crash loses no plan. */
  readonly next: { readonly startsAt: Date; readonly minutes: number }
}

/**
 * Starts a session, in one transaction: moves the bot's next session on, only while it is still the
 * one that was read, and inserts the running session. Two processes can therefore never both start
 * the same session, even while a lost leader has not noticed yet.
 *
 * @param db Database.
 * @param claim The bot, the times and the next plan.
 * @returns The session id, or `null` when the session was taken or the bot retired.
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
          // To the millisecond: a `Date` does not hold the microseconds a hand-written row can.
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

/** Stores what a bot carries to its next session. */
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

/** Stores how a session ended. */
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

/**
 * Marks as `interrupted` the `running` sessions that this process does not play: those a crashed
 * process left behind. Only the leader may call it.
 *
 * @param db Database.
 * @param ownSessionIds The sessions in progress in this process.
 * @param now The present. A session ends then, or at its planned end when that is earlier.
 * @returns How many sessions were marked.
 */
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

/** Counts the calls to the language model that started on the UTC day of an instant. */
export async function countAiCallsOfDay(db: Database, at: Date): Promise<number> {
  const [row] = await db
    .select({ count: count() })
    .from(botAiCalls)
    // A `budget` record is a call that was not made.
    .where(and(gte(botAiCalls.startedAt, startOfUtcDay(at)), ne(botAiCalls.status, 'budget')))
  return row?.count ?? 0
}

/**
 * Deletes the finished sessions that started before an instant, with their actions and calls.
 *
 * @param db Database.
 * @param before The instant.
 * @returns How many sessions were deleted.
 */
export async function deleteSessionsBefore(db: Database, before: Date): Promise<number> {
  const deleted = await db
    .delete(botSessions)
    .where(and(lt(botSessions.startedAt, before), ne(botSessions.status, 'running')))
    .returning({ id: botSessions.id })
  return deleted.length
}

/** Rows of `bot_actions` and `bot_ai_calls`, as the recorder inserts them. */
export type NewBotAction = typeof botActions.$inferInsert
export type NewBotAiCall = typeof botAiCalls.$inferInsert

export async function insertBotAction(db: Database, row: NewBotAction): Promise<void> {
  await db.insert(botActions).values(row)
}

export async function insertBotAiCall(db: Database, row: NewBotAiCall): Promise<void> {
  await db.insert(botAiCalls).values(row)
}

/** Whether a name is some player's, whatever its case. */
export async function isNameTaken(db: Pick<Database, 'select'>, name: string): Promise<boolean> {
  const rows = await db
    .select({ id: players.id })
    .from(players)
    .where(eq(sql`lower(${players.displayName})`, name.toLowerCase()))
    .limit(1)
  return rows.length > 0
}
