import { domainEvents } from '../db/schema.js'
import type { AppServices } from '../types/api.js'
import { WORLD_EVENT_SCOPE } from './domain-events/event-scope.js'

/** There is one row of it, whose `idempotency_key` is the event type itself. */
export const CHAT_CLEANUP_EVENT_TYPE = 'world.chat_messages.cleanup.v1'

export const CHAT_CLEANUP_INTERVAL_MS = 60 * 60 * 1000

export type ChatCleanupScheduleReport = {
  cleanupEvent: 'created' | 'existing'
}

/**
 * Due at once. It never moves an existing row, and the unique index on
 * `domain_events.idempotency_key` keeps the world at one row when two runs overlap.
 */
export async function ensureChatCleanupScheduled(
  services: Pick<AppServices, 'db'>,
): Promise<ChatCleanupScheduleReport> {
  const created = await services.db
    .insert(domainEvents)
    .values({
      ...WORLD_EVENT_SCOPE,
      eventType: CHAT_CLEANUP_EVENT_TYPE,
      payloadJson: {},
      idempotencyKey: CHAT_CLEANUP_EVENT_TYPE,
    })
    .onConflictDoNothing({ target: domainEvents.idempotencyKey })
    .returning({ id: domainEvents.id })
  return { cleanupEvent: created.length > 0 ? 'created' : 'existing' }
}

export function describeChatCleanupScheduleReport(report: ChatCleanupScheduleReport): string {
  return report.cleanupEvent === 'created'
    ? 'Chat: scheduled the cleanup event.'
    : 'Chat: nothing to schedule, the cleanup event exists.'
}
