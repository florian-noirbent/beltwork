import { eq, lt } from 'drizzle-orm'
import { z } from 'zod'
import { chatMessages, domainEvents } from '../../../db/schema.js'
import type { AppServices } from '../../../types/api.js'
import { CHAT_CLEANUP_INTERVAL_MS } from '../../chat-cleanup.service.js'
import type { DomainEventHandlerDefinition } from '../types.js'

/** The cleanup payload is an empty object: the event needs nothing but its due time. */
const chatCleanupPayloadSchema = z.object({})

/** Payload of `world.chat_messages.cleanup.v1`, which carries nothing. */
export type ChatCleanupPayload = Record<string, never>

const MS_PER_DAY = 24 * 60 * 60 * 1000

/**
 * Handler of `world.chat_messages.cleanup.v1`, a world-scoped event: it takes no station lock
 * (ADR-0003, section 5). It deletes the chat messages sent more than `CHAT_MESSAGE_RETENTION_DAYS`
 * before the event's `due_at`, then moves its own row one `CHAT_CLEANUP_INTERVAL_MS` later and puts
 * its processing columns back to their initial values. Like every handler it reads no clock: after
 * the worker was stopped for a while, the runs it missed follow one another on the next polls.
 */
export const chatCleanupEventHandler: DomainEventHandlerDefinition<
  ChatCleanupPayload,
  AppServices,
  'world'
> = {
  parsePayload: (payloadJson) =>
    chatCleanupPayloadSchema.safeParse(payloadJson).success ? {} : null,
  async handle({ tx, services, eventId, effectiveAt }) {
    const dueAt = effectiveAt.getTime()
    const sentBefore = new Date(dueAt - services.env.CHAT_MESSAGE_RETENTION_DAYS * MS_PER_DAY)
    const deleted = await tx.delete(chatMessages).where(lt(chatMessages.sentAt, sentBefore))

    const nextDueAt = new Date(dueAt + CHAT_CLEANUP_INTERVAL_MS)
    await tx
      .update(domainEvents)
      .set({
        dueAt: nextDueAt,
        processedAt: null,
        attempts: 0,
        lastError: null,
        nextAttemptAt: null,
        failedAt: null,
      })
      .where(eq(domainEvents.id, eventId))

    services.logger.info({ deleted: deleted.rowCount, sentBefore, nextDueAt }, 'chat_cleaned')
  },
}
