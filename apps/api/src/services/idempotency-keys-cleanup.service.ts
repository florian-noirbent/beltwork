import { domainEvents } from '../db/schema.js'
import type { AppServices } from '../types/api.js'
import { WORLD_EVENT_SCOPE } from './domain-events/event-scope.js'

export const IDEMPOTENCY_KEYS_CLEANUP_EVENT_TYPE = 'world.idempotency_keys.cleanup.v1'

export const IDEMPOTENCY_KEYS_CLEANUP_INTERVAL_MS = 60 * 60 * 1000

type IdempotencyKeysCleanupServices = Pick<AppServices, 'db'>

export type IdempotencyKeysCleanupReport = {
  cleanupEvent: 'created' | 'existing'
}

/**
 * Due at once. It never moves an existing row, and the unique index on
 * `domain_events.idempotency_key` keeps the world at one row when two runs overlap.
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

export function describeIdempotencyKeysCleanupReport(report: IdempotencyKeysCleanupReport): string {
  return report.cleanupEvent === 'created'
    ? 'Idempotency keys: scheduled the cleanup event.'
    : 'Idempotency keys: nothing to schedule, the cleanup event exists.'
}
