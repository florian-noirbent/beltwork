import { domainEvents } from '../db/schema.js'
import type { AppServices } from '../types/api.js'
import { WORLD_EVENT_SCOPE } from './domain-events/event-scope.js'

/**
 * The world-scoped event that deletes old idempotency keys (roadmap item `P1-10`). There is one
 * row of it, whose `idempotency_key` is the event type itself; its handler
 * (`handlers/idempotency-keys-cleanup.handler.ts`) moves the row to its next run.
 */
export const IDEMPOTENCY_KEYS_CLEANUP_EVENT_TYPE = 'world.idempotency_keys.cleanup.v1'

/** Time between two runs of the cleanup, in milliseconds: one hour. */
export const IDEMPOTENCY_KEYS_CLEANUP_INTERVAL_MS = 60 * 60 * 1000

/** What `ensureIdempotencyKeysCleanupScheduled` needs: the database. */
export type IdempotencyKeysCleanupServices = Pick<AppServices, 'db'>

/** Outcome of `ensureIdempotencyKeysCleanupScheduled`. */
export type IdempotencyKeysCleanupReport = {
  /** Whether this run created the cleanup event, or found it. */
  cleanupEvent: 'created' | 'existing'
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
export async function ensureIdempotencyKeysCleanupScheduled(
  services: IdempotencyKeysCleanupServices,
): Promise<IdempotencyKeysCleanupReport> {
  const created = await services.db
    .insert(domainEvents)
    .values({
      ...WORLD_EVENT_SCOPE,
      eventType: IDEMPOTENCY_KEYS_CLEANUP_EVENT_TYPE,
      payloadJson: {},
      idempotencyKey: IDEMPOTENCY_KEYS_CLEANUP_EVENT_TYPE,
    })
    .onConflictDoNothing({ target: domainEvents.idempotencyKey })
    .returning({ id: domainEvents.id })
  return { cleanupEvent: created.length > 0 ? 'created' : 'existing' }
}

/**
 * One-line summary of the step, for command-line output.
 *
 * @param report Outcome of `ensureIdempotencyKeysCleanupScheduled`.
 * @returns For example `Idempotency keys: scheduled the cleanup event.`
 */
export function describeIdempotencyKeysCleanupReport(report: IdempotencyKeysCleanupReport): string {
  return report.cleanupEvent === 'created'
    ? 'Idempotency keys: scheduled the cleanup event.'
    : 'Idempotency keys: nothing to schedule, the cleanup event exists.'
}
