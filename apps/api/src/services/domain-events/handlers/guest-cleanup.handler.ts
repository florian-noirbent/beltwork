import { eq } from 'drizzle-orm'
import { z } from 'zod'
import { domainEvents } from '../../../db/schema.js'
import type { AppServices } from '../../../types/api.js'
import { deleteAbandonedGuests, GUEST_CLEANUP_INTERVAL_MS } from '../../guest-cleanup.service.js'
import type { DomainEventHandlerDefinition } from '../types.js'

const guestCleanupPayloadSchema = z.object({})

type GuestCleanupPayload = Record<string, never>

/**
 * Deletes a batch of abandoned guests and moves its own row one interval later. Each deletion runs
 * in a transaction of its own that takes the guest's station lock first. It waits for nothing that
 * the handler's transaction holds, so the two cannot deadlock. A deletion stays committed when the
 * handler later fails.
 */
export const guestCleanupEventHandler: DomainEventHandlerDefinition<
  GuestCleanupPayload,
  AppServices,
  'world'
> = {
  parsePayload: (payloadJson) =>
    guestCleanupPayloadSchema.safeParse(payloadJson).success ? {} : null,
  async handle({ tx, services, eventId, effectiveAt }) {
    const deleted = await deleteAbandonedGuests(services, effectiveAt)

    const nextDueAt = new Date(effectiveAt.getTime() + GUEST_CLEANUP_INTERVAL_MS)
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

    services.logger.info({ deleted, nextDueAt }, 'abandoned_guests_deleted')
  },
}
