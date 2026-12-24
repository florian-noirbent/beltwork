import { domainEvents } from '../db/schema.js'
import type { AppServices } from '../types/api.js'
import { WORLD_EVENT_SCOPE } from './domain-events/event-scope.js'

/**
 * The world-scoped event that deletes the rows nothing needs any more: ended sessions, old journal
 * entries, and old depleted asteroids with their finished mining operations. There is one row of
 * it, whose `idempotency_key` is the event type itself; its handler
 * (`handlers/old-rows-cleanup.handler.ts`) moves the row to its next run.
 */
export const OLD_ROWS_CLEANUP_EVENT_TYPE = 'world.old_rows.cleanup.v1'

/** Time between two runs of the cleanup, in milliseconds: one hour. */
export const OLD_ROWS_CLEANUP_INTERVAL_MS = 60 * 60 * 1000

/** How long a session is kept after it expired or was revoked, in days. */
export const ENDED_SESSION_RETENTION_DAYS = 1

/** How long a depleted asteroid is kept after its units last changed, in days. */
export const DEPLETED_ASTEROID_RETENTION_DAYS = 7

/** Most sessions, and most journal entries, one run deletes. The next runs delete the rest. */
export const OLD_ROWS_CLEANUP_BATCH_SIZE = 5_000

/** Most asteroids one run deletes. Each takes its operations and its scans with it. */
export const DEPLETED_ASTEROIDS_BATCH_SIZE = 200

/** Outcome of `ensureOldRowsCleanupScheduled`. */
export type OldRowsCleanupScheduleReport = {
  /** Whether this run created the cleanup event, or found it. */
  cleanupEvent: 'created' | 'existing'
}

/**
 * Creates the row of the cleanup event if it is missing, due at once (the database time). A step
 * of the world bootstrap. It never moves an existing row, so running it again changes nothing.
 *
 * @param services Database.
 * @returns What it created.
 */
export async function ensureOldRowsCleanupScheduled(
  services: Pick<AppServices, 'db'>,
): Promise<OldRowsCleanupScheduleReport> {
  const created = await services.db
    .insert(domainEvents)
    .values({
      ...WORLD_EVENT_SCOPE,
      eventType: OLD_ROWS_CLEANUP_EVENT_TYPE,
      payloadJson: {},
      idempotencyKey: OLD_ROWS_CLEANUP_EVENT_TYPE,
    })
    .onConflictDoNothing({ target: domainEvents.idempotencyKey })
    .returning({ id: domainEvents.id })
  return { cleanupEvent: created.length > 0 ? 'created' : 'existing' }
}

/**
 * One-line summary of the step, for command-line output.
 *
 * @param report Outcome of `ensureOldRowsCleanupScheduled`.
 * @returns For example `Old rows: scheduled the cleanup event.`
 */
export function describeOldRowsCleanupScheduleReport(report: OldRowsCleanupScheduleReport): string {
  return report.cleanupEvent === 'created'
    ? 'Old rows: scheduled the cleanup event.'
    : 'Old rows: nothing to schedule, the cleanup event exists.'
}
