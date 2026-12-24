import { eq } from 'drizzle-orm'
import { z } from 'zod'
import { domainEvents } from '../../../db/schema.js'
import { mapRules } from '../../../map/config.js'
import type { AppServices } from '../../../types/api.js'
import { topUpAsteroidBeltInTransaction } from '../../asteroid-belt.service.js'
import type { DomainEventHandlerDefinition } from '../types.js'

/** For a row that runs once, the asteroid or the station that triggered it is only logged. */
const asteroidBeltTopUpPayloadSchema = z.discriminatedUnion('trigger', [
  z.object({ trigger: z.literal('schedule') }),
  z.object({ trigger: z.literal('depletion'), asteroid_id: z.guid() }),
  z.object({ trigger: z.literal('station_created'), station_id: z.guid() }),
  z.object({ trigger: z.literal('station_returned'), station_id: z.guid() }),
])

type AsteroidBeltTopUpPayload = z.infer<typeof asteroidBeltTopUpPayloadSchema>

/**
 * Tops the belt up at the event's `due_at`, which seeds the placement, so a retry draws the same
 * numbers. The repeating row (`schedule`) then moves one interval later, and a row that runs once
 * is deleted.
 */
export const asteroidBeltTopUpEventHandler: DomainEventHandlerDefinition<
  AsteroidBeltTopUpPayload,
  AppServices,
  'world'
> = {
  parsePayload: (payloadJson) => {
    const parsed = asteroidBeltTopUpPayloadSchema.safeParse(payloadJson)
    return parsed.success ? parsed.data : null
  },
  async handle({ tx, services, eventId, effectiveAt, payload }) {
    const report = await topUpAsteroidBeltInTransaction(tx, services.catalog, effectiveAt)

    if (payload.trigger === 'schedule') {
      const nextDueAt = new Date(
        effectiveAt.getTime() + mapRules(services.catalog).asteroidSpawnRules.topUpIntervalMs,
      )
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
    } else {
      await tx.delete(domainEvents).where(eq(domainEvents.id, eventId))
    }

    const logFields = { ...payload, ...report, effectiveAt }
    if (report.stationsShort > 0 || report.unplaced > 0) {
      services.logger.warn(logFields, 'asteroid_belt_short')
    } else {
      services.logger.info(logFields, 'asteroid_belt_topped_up')
    }
  },
}
