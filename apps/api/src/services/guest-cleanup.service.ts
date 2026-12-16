import { and, asc, eq, exists, gt, isNull, lte, not, sql, type SQL } from 'drizzle-orm'
import { domainEvents, playerIdentities, players, sessions } from '../db/schema.js'
import type { AppServices } from '../types/api.js'
import { WORLD_EVENT_SCOPE } from './domain-events/event-scope.js'
import { deletePlayerUnderStationLock } from './session.service.js'

/**
 * The world-scoped event that deletes abandoned guests (roadmap item `P8-06`). There is one row of
 * it, whose `idempotency_key` is the event type itself; its handler
 * (`handlers/guest-cleanup.handler.ts`) moves the row to its next run.
 */
export const GUEST_CLEANUP_EVENT_TYPE = 'world.guests.cleanup.v1'

/** Time between two runs of the cleanup, in milliseconds: one hour. */
export const GUEST_CLEANUP_INTERVAL_MS = 60 * 60 * 1000

/** Most guests one run deletes. A larger backlog is worked off over the next runs. */
export const GUEST_CLEANUP_BATCH_SIZE = 100

/**
 * Least age of a guest before the cleanup may delete them, in milliseconds: one day. A guest is
 * created in several statements (`start-now` inserts the player, then the station, then the
 * session), so a guest younger than this may still be about to receive their first session.
 */
export const ABANDONED_GUEST_MIN_AGE_MS = 24 * 60 * 60 * 1000

/** What the cleanup needs: the database, the station ports that the deletion locks with. */
export type GuestCleanupServices = Pick<
  AppServices,
  'db' | 'stationTransactions' | 'stationRepository'
>

/** Outcome of `ensureGuestCleanupScheduled`. */
export type GuestCleanupScheduleReport = {
  /** Whether this run created the cleanup event, or found it. */
  cleanupEvent: 'created' | 'existing'
}

/**
 * The condition that makes a player an abandoned guest at an instant: nobody can ever sign in as
 * them again, so nothing they own can be reached.
 *
 * - They are a guest (`auth_type = 'guest'`) with no email, no password and no linked identity, so
 *   no sign-in route leads to them.
 * - None of their sessions is live: each is revoked or expired at `at`. A session is never
 *   extended, so one that is not live never becomes live again.
 * - They were created at least `ABANDONED_GUEST_MIN_AGE_MS` before `at`.
 *
 * @param at The instant the condition is judged at.
 * @returns A condition on `players`.
 */
export function abandonedGuestCondition(at: Date): SQL {
  const condition = and(
    eq(players.authType, 'guest'),
    isNull(players.email),
    isNull(players.passwordHash),
    lte(players.createdAt, new Date(at.getTime() - ABANDONED_GUEST_MIN_AGE_MS)),
    not(
      exists(
        sql`(select 1 from ${playerIdentities} where ${playerIdentities.playerId} = ${players.id})`,
      ),
    ),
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

/**
 * Lists the abandoned guests at an instant (`abandonedGuestCondition`), the oldest first.
 *
 * @param services Database.
 * @param at The instant the condition is judged at.
 * @param limit Most ids to return.
 * @returns Player ids.
 */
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
 * Deletes up to `GUEST_CLEANUP_BATCH_SIZE` abandoned guests at an instant, each in a transaction of
 * its own that takes the guest's station lock first (`deletePlayerUnderStationLock`), like the
 * deletion of a guest at logout. Each deletion checks the condition again under the lock, so a
 * player who stopped being an abandoned guest in between is kept. The deletion cascades to the
 * station and every row of it, and keeps the guest's ledger accounts and contract contributions
 * with `player_id` set to `null` (ADR-0008, ADR-0011).
 *
 * @param services Database and station ports.
 * @param at The instant the condition is judged at.
 * @returns How many guests were deleted.
 */
export async function deleteAbandonedGuests(
  services: GuestCleanupServices,
  at: Date,
): Promise<number> {
  const playerIds = await findAbandonedGuestIds(services, at, GUEST_CLEANUP_BATCH_SIZE)
  let deleted = 0
  for (const playerId of playerIds) {
    if (await deletePlayerUnderStationLock(services, playerId, abandonedGuestCondition(at))) {
      deleted += 1
    }
  }
  return deleted
}

/**
 * Creates the row of the cleanup event if it is missing, due at once (the database time). A step
 * of the world bootstrap. It never moves an existing row, so running it again changes nothing;
 * the unique index on `domain_events.idempotency_key` keeps the world at one row when two runs
 * overlap.
 *
 * @param services Database.
 * @returns What it created.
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

/**
 * One-line summary of the step, for command-line output.
 *
 * @param report Outcome of `ensureGuestCleanupScheduled`.
 * @returns For example `Guests: scheduled the cleanup event.`
 */
export function describeGuestCleanupScheduleReport(report: GuestCleanupScheduleReport): string {
  return report.cleanupEvent === 'created'
    ? 'Guests: scheduled the cleanup event.'
    : 'Guests: nothing to schedule, the cleanup event exists.'
}
