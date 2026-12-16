import { eq } from 'drizzle-orm'
import { z } from 'zod'
import { domainEvents } from '../../../db/schema.js'
import type { AppServices } from '../../../types/api.js'
import { deleteAbandonedGuests, GUEST_CLEANUP_INTERVAL_MS } from '../../guest-cleanup.service.js'
import type { DomainEventHandlerDefinition } from '../types.js'

/** The cleanup payload is an empty object: the event needs nothing but its due time. */
const guestCleanupPayloadSchema = z.object({})

/** Payload of `world.guests.cleanup.v1`, which carries nothing. */
export type GuestCleanupPayload = Record<string, never>

/**
 * Handler of `world.guests.cleanup.v1`, a world-scoped event. It deletes the guests that are
 * abandoned at the event's `due_at` (`deleteAbandonedGuests`: no credentials and no live session,
 * so nobody can sign in as them again), at most `GUEST_CLEANUP_BATCH_SIZE` per run, then moves
 * its own row one `GUEST_CLEANUP_INTERVAL_MS` later and puts its processing columns back to their
 * initial values. Like every handler it reads no clock: after the worker was stopped for a while,
 * the runs it missed follow one another on the next polls, which also works off a backlog larger
 * than one batch.
 *
 * Its own transaction (`tx`) locks no station, as ADR-0003, section 5 requires of a world-scoped
 * handler. Each deletion runs in a transaction of its own that takes the guest's station lock
 * first, like the logout. Those transactions wait for nothing this handler's transaction holds
 * (only its own event row, which no settle touches), so they cannot deadlock with it. A deletion
 * commits even when the handler later fails; the retry finds the guests that are left.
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
        processedAt: null,
        attempts: 0,
        lastError: null,
        nextAttemptAt: null,
        failedAt: null,
      })
      .where(eq(domainEvents.id, eventId))

    services.logger.info({ deleted, nextDueAt }, 'abandoned_guests_deleted')
  },
}
