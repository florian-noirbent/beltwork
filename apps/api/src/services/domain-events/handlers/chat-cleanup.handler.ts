import { eq, lt } from 'drizzle-orm'
import { z } from 'zod'
import { chatMessages, domainEvents } from '../../../db/schema.js'
import type { AppServices } from '../../../types/api.js'
import { CHAT_CLEANUP_INTERVAL_MS } from '../../chat-cleanup.service.js'
import type { DomainEventHandlerDefinition } from '../types.js'

const chatCleanupPayloadSchema = z.object({})

type ChatCleanupPayload = Record<string, never>

const MS_PER_DAY = 24 * 60 * 60 * 1000

/**
 * Deletes the messages older than `CHAT_MESSAGE_RETENTION_DAYS` and moves its own row one interval
 * later. It reads no clock: runs missed while the worker was stopped follow one another on the next
 * polls.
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
        attempts: 0,
        lastError: null,
        nextAttemptAt: null,
        failedAt: null,
      })
      .where(eq(domainEvents.id, eventId))

    services.logger.info({ deleted: deleted.rowCount, sentBefore, nextDueAt }, 'chat_cleaned')
  },
}
