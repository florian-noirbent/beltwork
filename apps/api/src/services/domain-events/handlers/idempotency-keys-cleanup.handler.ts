import { eq } from 'drizzle-orm'
import { z } from 'zod'
import { domainEvents } from '../../../db/schema.js'
import type { AppServices } from '../../../types/api.js'
import { IDEMPOTENCY_KEYS_CLEANUP_INTERVAL_MS } from '../../idempotency-keys-cleanup.service.js'
import type { DomainEventHandlerDefinition } from '../types.js'

/** The cleanup payload is an empty object: the event needs nothing but its due time. */
const idempotencyKeysCleanupPayloadSchema = z.object({})

/** Payload of `world.idempotency_keys.cleanup.v1`, which carries nothing. */
export type IdempotencyKeysCleanupPayload = Record<string, never>

const MS_PER_HOUR = 60 * 60 * 1000

/**
 * Handler of `world.idempotency_keys.cleanup.v1`, a world-scoped event: it holds no station lock
 * and takes none (ADR-0003, section 5). It deletes the idempotency keys created more than
 * `IDEMPOTENCY_KEY_RETENTION_HOURS` before the event's `due_at`, then moves its own row one
 * `IDEMPOTENCY_KEYS_CLEANUP_INTERVAL_MS` later and puts its processing columns back to their
 * initial values. Like every handler it reads no clock (`docs/architecture.md`, section 4.10):
 * after the worker was stopped for a while, the runs it missed follow one another on the next
 * polls, each a delete by `idempotency_keys_created_at_idx`, until the row is due in the future.
 *
 * The keys it deletes are locked by no command: a command reads a key without a lock and writes
 * only a key it found unused, and a key old enough to be deleted is no longer written. So the
 * delete waits for no command, and a command that reads a key while it is being deleted either
 * replays it or finds it gone.
 */
export const idempotencyKeysCleanupEventHandler: DomainEventHandlerDefinition<
  IdempotencyKeysCleanupPayload,
  AppServices,
  'world'
> = {
  parsePayload: (payloadJson) =>
    idempotencyKeysCleanupPayloadSchema.safeParse(payloadJson).success ? {} : null,
  async handle({ tx, services, eventId, effectiveAt }) {
    const dueAt = effectiveAt.getTime()
    const createdBefore = dueAt - services.env.IDEMPOTENCY_KEY_RETENTION_HOURS * MS_PER_HOUR
    const deleted = await services.idempotencyKeys.deleteCreatedBefore(tx, createdBefore)

    const nextDueAt = new Date(dueAt + IDEMPOTENCY_KEYS_CLEANUP_INTERVAL_MS)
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

    services.logger.info(
      { deleted, createdBefore: new Date(createdBefore), nextDueAt },
      'idempotency_keys_cleaned',
    )
  },
}
