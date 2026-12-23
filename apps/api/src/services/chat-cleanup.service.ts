import { domainEvents } from '../db/schema.js'
import type { AppServices } from '../types/api.js'
import { WORLD_EVENT_SCOPE } from './domain-events/event-scope.js'

/**
 * The world-scoped event that deletes old messages of the world chat. There is one row of it, whose
 * `idempotency_key` is the event type itself; its handler (`handlers/chat-cleanup.handler.ts`)
 * moves the row to its next run.
 */
export const CHAT_CLEANUP_EVENT_TYPE = 'world.chat_messages.cleanup.v1'

/** Time between two runs of the cleanup, in milliseconds: one hour. */
export const CHAT_CLEANUP_INTERVAL_MS = 60 * 60 * 1000

/** Outcome of `ensureChatCleanupScheduled`. */
export type ChatCleanupScheduleReport = {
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

/**
 * One-line summary of the step, for command-line output.
 *
 * @param report Outcome of `ensureChatCleanupScheduled`.
 * @returns For example `Chat: scheduled the cleanup event.`
 */
export function describeChatCleanupScheduleReport(report: ChatCleanupScheduleReport): string {
  return report.cleanupEvent === 'created'
    ? 'Chat: scheduled the cleanup event.'
    : 'Chat: nothing to schedule, the cleanup event exists.'
}
