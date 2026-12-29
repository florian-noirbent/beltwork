import { and, eq, gt, isNotNull, isNull, lt, notExists, or } from 'drizzle-orm'
import { z } from 'zod'
import type { Tx } from '../../../db/client.js'
import { chatMessages, chatReports, chatStandings, domainEvents } from '../../../db/schema.js'
import type { AppServices } from '../../../types/api.js'
import { CHAT_CLEANUP_INTERVAL_MS } from '../../chat-cleanup.service.js'
import type { DomainEventHandlerDefinition } from '../types.js'

const chatCleanupPayloadSchema = z.object({})

type ChatCleanupPayload = Record<string, never>

const MS_PER_DAY = 24 * 60 * 60 * 1000

/**
 * Deletes the messages older than `CHAT_MESSAGE_RETENTION_DAYS` and the reports older than
 * `CHAT_REPORT_RETENTION_DAYS`, and moves its own row one interval later. It reads no clock: runs missed while the worker was stopped follow one another on the next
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

    const { CHAT_REPORT_RETENTION_DAYS } = services.env
    const reportedBefore = new Date(dueAt - CHAT_REPORT_RETENTION_DAYS * MS_PER_DAY)
    await deleteOldReports(tx, reportedBefore, effectiveAt)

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

/** Keeps those about a suspended player, whose suspension only the link of a report ends. */
async function deleteOldReports(tx: Tx, reportedBefore: Date, now: Date): Promise<void> {
  const runningSuspension = tx
    .select({ playerId: chatStandings.playerId })
    .from(chatStandings)
    .where(
      and(
        eq(chatStandings.playerId, chatReports.reportedPlayerId),
        isNotNull(chatStandings.suspendedAt),
        or(isNull(chatStandings.suspendedUntil), gt(chatStandings.suspendedUntil, now)),
      ),
    )
  await tx
    .delete(chatReports)
    .where(and(lt(chatReports.createdAt, reportedBefore), notExists(runningSuspension)))
}
