import { and, asc, count, desc, eq, gte, max, sql } from 'drizzle-orm'
import type { Database } from '../../db/client.js'
import { botActions, botAiCalls, botPlayers, botSessions, players } from '../../db/schema.js'

const SESSIONS_SHOWN = 60
const CALLS_SHOWN = 100

/** Active bots first, then the ones seen last. */
export async function listBots(db: Database) {
  const last = db
    .select({ playerId: botSessions.playerId, startedAt: max(botSessions.startedAt).as('last_at') })
    .from(botSessions)
    .groupBy(botSessions.playerId)
    .as('last_sessions')
  return db
    .select({
      playerId: botPlayers.playerId,
      name: players.displayName,
      profileId: botPlayers.profileId,
      status: botPlayers.status,
      chats: botPlayers.chats,
      createdAt: botPlayers.createdAt,
      retiredReason: botPlayers.retiredReason,
      nextSessionAt: botPlayers.nextSessionAt,
      lastSessionAt: last.startedAt,
    })
    .from(botPlayers)
    .innerJoin(players, eq(players.id, botPlayers.playerId))
    .leftJoin(last, eq(last.playerId, botPlayers.playerId))
    .orderBy(asc(botPlayers.status), sql`${last.startedAt} desc nulls last`, players.displayName)
}

export async function summariseAiCalls(db: Database, since: Date) {
  return db
    .select({
      purpose: botAiCalls.purpose,
      model: botAiCalls.model,
      status: botAiCalls.status,
      calls: count(),
      inputTokens: sql<number>`coalesce(sum(${botAiCalls.inputTokens}), 0)`.mapWith(Number),
      outputTokens: sql<number>`coalesce(sum(${botAiCalls.outputTokens}), 0)`.mapWith(Number),
      averageMs: sql<number>`round(avg(${botAiCalls.latencyMs}))`.mapWith(Number),
    })
    .from(botAiCalls)
    .where(gte(botAiCalls.startedAt, since))
    .groupBy(botAiCalls.purpose, botAiCalls.model, botAiCalls.status)
    .orderBy(botAiCalls.purpose, botAiCalls.model, botAiCalls.status)
}

export async function summariseActions(db: Database, since: Date) {
  return db
    .select({
      kind: botActions.kind,
      outcome: botActions.outcome,
      code: botActions.code,
      actions: count(),
    })
    .from(botActions)
    .innerJoin(botSessions, eq(botSessions.id, botActions.sessionId))
    .where(and(gte(botSessions.startedAt, since), gte(botActions.at, since)))
    .groupBy(botActions.kind, botActions.outcome, botActions.code)
    .orderBy(desc(count()), botActions.kind)
}

export async function listAiCalls(
  db: Database,
  filter: { readonly purpose: string | null; readonly status: string | null },
) {
  return db
    .select({
      id: botAiCalls.id,
      sessionId: botAiCalls.sessionId,
      playerId: botSessions.playerId,
      name: players.displayName,
      purpose: botAiCalls.purpose,
      model: botAiCalls.model,
      status: botAiCalls.status,
      parsed: botAiCalls.parsed,
      error: botAiCalls.error,
      startedAt: botAiCalls.startedAt,
      latencyMs: botAiCalls.latencyMs,
    })
    .from(botAiCalls)
    .innerJoin(botSessions, eq(botSessions.id, botAiCalls.sessionId))
    .innerJoin(players, eq(players.id, botSessions.playerId))
    .where(
      and(
        filter.purpose === null ? undefined : eq(botAiCalls.purpose, filter.purpose),
        filter.status === null ? undefined : eq(botAiCalls.status, filter.status),
      ),
    )
    .orderBy(desc(botAiCalls.id))
    .limit(CALLS_SHOWN)
}

export async function readBot(db: Database, playerId: string) {
  const [bot] = await db
    .select({ bot: botPlayers, name: players.displayName, lastSeenAt: players.lastSeenAt })
    .from(botPlayers)
    .innerJoin(players, eq(players.id, botPlayers.playerId))
    .where(eq(botPlayers.playerId, playerId))
  return bot ?? null
}

export async function listSessionsOfBot(db: Database, playerId: string) {
  return db
    .select({
      id: botSessions.id,
      status: botSessions.status,
      startedAt: botSessions.startedAt,
      endedAt: botSessions.endedAt,
      error: botSessions.error,
      actions: db.$count(botActions, eq(botActions.sessionId, botSessions.id)),
      calls: db.$count(botAiCalls, eq(botAiCalls.sessionId, botSessions.id)),
    })
    .from(botSessions)
    .where(eq(botSessions.playerId, playerId))
    .orderBy(desc(botSessions.startedAt))
    .limit(SESSIONS_SHOWN)
}

export async function readSession(db: Database, sessionId: string) {
  const [session] = await db
    .select({ session: botSessions, name: players.displayName, profileId: botPlayers.profileId })
    .from(botSessions)
    .innerJoin(botPlayers, eq(botPlayers.playerId, botSessions.playerId))
    .innerJoin(players, eq(players.id, botSessions.playerId))
    .where(eq(botSessions.id, sessionId))
  if (session === undefined) {
    return null
  }
  const [actions, calls] = await Promise.all([
    db
      .select()
      .from(botActions)
      .where(eq(botActions.sessionId, sessionId))
      .orderBy(asc(botActions.id)),
    db
      .select()
      .from(botAiCalls)
      .where(eq(botAiCalls.sessionId, sessionId))
      .orderBy(asc(botAiCalls.id)),
  ])
  return { ...session, actions, calls }
}
