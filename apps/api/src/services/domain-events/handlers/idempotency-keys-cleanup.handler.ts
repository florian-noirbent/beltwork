import { eq } from 'drizzle-orm'
import { z } from 'zod'
import { domainEvents } from '../../../db/schema.js'
import type { AppServices } from '../../../types/api.js'
import { IDEMPOTENCY_KEYS_CLEANUP_INTERVAL_MS } from '../../idempotency-keys-cleanup.service.js'
import type { DomainEventHandlerDefinition } from '../types.js'

const idempotencyKeysCleanupPayloadSchema = z.object({})

type IdempotencyKeysCleanupPayload = Record<string, never>

const MS_PER_HOUR = 60 * 60 * 1000

/**
 * Deletes the keys older than `IDEMPOTENCY_KEY_RETENTION_HOURS` and moves its own row one interval
 * later. No command locks a key that old, so the delete waits for none.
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
