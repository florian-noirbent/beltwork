import { and, asc, eq, exists, gt, isNull, lte, not, sql, type SQL } from 'drizzle-orm'
import { domainEvents, players, sessions } from '../db/schema.js'
import type { AppServices } from '../types/api.js'
import { WORLD_EVENT_SCOPE } from './domain-events/event-scope.js'
import {
  deletePlayerUnderStationLock,
  guestWithoutCredentialsCondition,
  type PlayerDeletionServices,
} from './session.service.js'

/** There is one row of it, whose `idempotency_key` is the event type itself. */
export const GUEST_CLEANUP_EVENT_TYPE = 'world.guests.cleanup.v1'

export const GUEST_CLEANUP_INTERVAL_MS = 60 * 60 * 1000

/** A larger backlog is worked off over the next runs. */
const GUEST_CLEANUP_BATCH_SIZE = 100

/**
 * A guest is created in several statements (player, station, session), so a younger one may still
 * be about to receive their first session.
 */
export const ABANDONED_GUEST_MIN_AGE_MS = 24 * 60 * 60 * 1000

type GuestCleanupServices = Pick<AppServices, 'db'> & PlayerDeletionServices

export type GuestCleanupScheduleReport = {
  cleanupEvent: 'created' | 'existing'
}

/**
 * A player that nobody can ever sign in as again: a guest without credentials, with no live session
 * (an expired one is never extended), created at least `ABANDONED_GUEST_MIN_AGE_MS` before `at`.
 */
function abandonedGuestCondition(at: Date): SQL {
  const condition = and(
    guestWithoutCredentialsCondition(),
    lte(players.createdAt, new Date(at.getTime() - ABANDONED_GUEST_MIN_AGE_MS)),
    not(
      exists(
        sql`(select 1 from ${sessions} where ${and(
          eq(sessions.playerId, players.id),
          isNull(sessions.revokedAt),
          gt(sessions.expiresAt, at),
        )})`,
      ),
    ),
  )
  // `and` of defined conditions is always defined; the check satisfies its type.
  if (condition === undefined) {
    throw new Error('abandonedGuestCondition: empty condition')
  }
  return condition
}

export async function findAbandonedGuestIds(
  services: Pick<AppServices, 'db'>,
  at: Date,
  limit: number,
): Promise<string[]> {
  const rows = await services.db
    .select({ id: players.id })
    .from(players)
    .where(abandonedGuestCondition(at))
    .orderBy(asc(players.createdAt), asc(players.id))
    .limit(limit)
  return rows.map((row) => row.id)
}

/**
 * Each in a transaction of its own that takes the guest's station lock first and checks the
 * condition again under it. The guest's ledger accounts and contract contributions stay, with
 * `player_id` set to `null` (ADR-0008, ADR-0011).
 */
export async function deleteAbandonedGuests(
  services: GuestCleanupServices,
  at: Date,
): Promise<number> {
  const playerIds = await findAbandonedGuestIds(services, at, GUEST_CLEANUP_BATCH_SIZE)
  let deleted = 0
  for (const playerId of playerIds) {
    const onlyIf = abandonedGuestCondition(at)
    if (await deletePlayerUnderStationLock(services, playerId, { onlyIf })) {
      deleted += 1
    }
  }
  return deleted
}

/**
 * Due at once. It never moves an existing row, and the unique index on
 * `domain_events.idempotency_key` keeps the world at one row when two runs overlap.
 */
export async function ensureGuestCleanupScheduled(
  services: Pick<AppServices, 'db'>,
): Promise<GuestCleanupScheduleReport> {
  const created = await services.db
    .insert(domainEvents)
    .values({
      ...WORLD_EVENT_SCOPE,
      eventType: GUEST_CLEANUP_EVENT_TYPE,
      payloadJson: {},
      idempotencyKey: GUEST_CLEANUP_EVENT_TYPE,
    })
    .onConflictDoNothing({ target: domainEvents.idempotencyKey })
    .returning({ id: domainEvents.id })
  return { cleanupEvent: created.length > 0 ? 'created' : 'existing' }
}

export function describeGuestCleanupScheduleReport(report: GuestCleanupScheduleReport): string {
  return report.cleanupEvent === 'created'
    ? 'Guests: scheduled the cleanup event.'
    : 'Guests: nothing to schedule, the cleanup event exists.'
}
