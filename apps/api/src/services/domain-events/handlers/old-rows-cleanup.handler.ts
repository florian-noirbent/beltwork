import { eq } from 'drizzle-orm'
import { z } from 'zod'
import { journalEntryMatchOfGoal } from '../../../application/objectives/objective-progress.js'
import { domainEvents } from '../../../db/schema.js'
import {
  deleteDepletedAsteroids,
  deleteEndedSessions,
  deleteExpiredPasswordResetTokens,
  deleteOldJournalEntries,
} from '../../../infra/old-rows.js'
import type { AppServices } from '../../../types/api.js'
import {
  DEPLETED_ASTEROID_RETENTION_DAYS,
  DEPLETED_ASTEROIDS_BATCH_SIZE,
  ENDED_SESSION_RETENTION_DAYS,
  OLD_ROWS_CLEANUP_BATCH_SIZE,
  OLD_ROWS_CLEANUP_INTERVAL_MS,
} from '../../old-rows-cleanup.service.js'
import type { DomainEventHandlerDefinition } from '../types.js'

/** The cleanup payload is an empty object: the event needs nothing but its due time. */
const oldRowsCleanupPayloadSchema = z.object({})

/** Payload of `world.old_rows.cleanup.v1`, which carries nothing. */
export type OldRowsCleanupPayload = Record<string, never>

const MS_PER_DAY = 24 * 60 * 60 * 1000

/**
 * Handler of `world.old_rows.cleanup.v1`, a world-scoped event: it takes no station lock (ADR-0003,
 * section 5). It deletes a batch of ended sessions, expired password reset tokens, old journal entries and old depleted
 * asteroids, each judged at the event's `due_at`, then moves its own row one
 * `OLD_ROWS_CLEANUP_INTERVAL_MS` later. The deletes skip locked rows, so they wait for no one.
 */
export const oldRowsCleanupEventHandler: DomainEventHandlerDefinition<
  OldRowsCleanupPayload,
  AppServices,
  'world'
> = {
  parsePayload: (payloadJson) =>
    oldRowsCleanupPayloadSchema.safeParse(payloadJson).success ? {} : null,
  async handle({ tx, services, eventId, effectiveAt }) {
    const { objectives, contract_steps: contractSteps } = services.catalog.config.objectives
    const dueAt = effectiveAt.getTime()
    const daysBefore = (days: number) => new Date(dueAt - days * MS_PER_DAY)

    const sessions = await deleteEndedSessions(
      tx,
      daysBefore(ENDED_SESSION_RETENTION_DAYS),
      OLD_ROWS_CLEANUP_BATCH_SIZE,
    )
    const passwordResetTokens = await deleteExpiredPasswordResetTokens(
      tx,
      effectiveAt,
      OLD_ROWS_CLEANUP_BATCH_SIZE,
    )
    const journalEntries = await deleteOldJournalEntries(tx, {
      before: daysBefore(services.env.JOURNAL_RETENTION_DAYS),
      keepFirstOf: [...objectives, ...contractSteps].map(({ goal }) =>
        journalEntryMatchOfGoal(goal),
      ),
      limit: OLD_ROWS_CLEANUP_BATCH_SIZE,
    })
    const asteroids = await deleteDepletedAsteroids(
      tx,
      daysBefore(DEPLETED_ASTEROID_RETENTION_DAYS),
      DEPLETED_ASTEROIDS_BATCH_SIZE,
    )

    const nextDueAt = new Date(dueAt + OLD_ROWS_CLEANUP_INTERVAL_MS)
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

    services.logger.info(
      { sessions, passwordResetTokens, journalEntries, ...asteroids, nextDueAt },
      'old_rows_deleted',
    )
  },
}
