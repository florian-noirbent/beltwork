import { eq } from 'drizzle-orm'
import { z } from 'zod'
import { domainEvents } from '../../../db/schema.js'
import { mapRules } from '../../../map/config.js'
import type { AppServices } from '../../../types/api.js'
import { topUpAsteroidBeltInTransaction } from '../../asteroid-belt.service.js'
import type { DomainEventHandlerDefinition } from '../types.js'

/**
 * Payload of `world.asteroid_belt.top_up.v1`: why the row exists, and for a row that runs once,
 * the asteroid or the station that triggered it, which is logged and read by nothing else.
 */
const asteroidBeltTopUpPayloadSchema = z.discriminatedUnion('trigger', [
  z.object({ trigger: z.literal('schedule') }),
  z.object({ trigger: z.literal('depletion'), asteroid_id: z.guid() }),
  z.object({ trigger: z.literal('station_created'), station_id: z.guid() }),
  z.object({ trigger: z.literal('station_returned'), station_id: z.guid() }),
])

/** Payload of `world.asteroid_belt.top_up.v1`. */
export type AsteroidBeltTopUpPayload = z.infer<typeof asteroidBeltTopUpPayloadSchema>

/**
 * Handler of `world.asteroid_belt.top_up.v1`, a world-scoped event: it holds no station lock and
 * takes none (ADR-0003, section 5). It tops the belt up at the event's `due_at`
 * (`topUpAsteroidBeltInTransaction`), which seeds the placement and dates the new asteroids. Then
 * the repeating row (`schedule`) moves one `top_up_interval_sec` after its `due_at`, with its
 * processing columns put back to their initial values, and a row that runs once (`depletion`,
 * `station_created`, `station_returned`) is deleted.
 *
 * It is idempotent: a top-up that finds the belt at its target, and every station at its
 * guarantee when that is on, creates nothing, so a second run at the same or a later instant
 * changes nothing but the row. A retry after a failure runs at the same `due_at`, so it draws the
 * same numbers. Like every handler it reads no clock (`docs/architecture.md`, section 4.10): after
 * the worker was stopped, the scheduled runs it missed follow one another on the next polls, and
 * all but the first find nothing to do.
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
          processedAt: null,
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
