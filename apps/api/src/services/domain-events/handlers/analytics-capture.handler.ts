import { eq } from 'drizzle-orm'
import { z } from 'zod'
import { domainEvents } from '../../../db/schema.js'
import { captureAnalytics } from '../../../infra/analytics-capture.js'
import type { AppServices } from '../../../types/api.js'
import { ANALYTICS_CAPTURE_INTERVAL_MS, analyticsMilestonesOf } from '../../analytics.service.js'
import type { DomainEventHandlerDefinition } from '../types.js'

const analyticsCapturePayloadSchema = z.object({})

type AnalyticsCapturePayload = Record<string, never>

/** Copies what the analytics keep of the game, and moves its own row one interval later. */
export const analyticsCaptureEventHandler: DomainEventHandlerDefinition<
  AnalyticsCapturePayload,
  AppServices,
  'world'
> = {
  parsePayload: (payloadJson) =>
    analyticsCapturePayloadSchema.safeParse(payloadJson).success ? {} : null,
  async handle({ tx, services, eventId, effectiveAt }) {
    await captureAnalytics(tx, {
      at: effectiveAt,
      milestones: analyticsMilestonesOf(services.catalog),
    })

    const nextDueAt = new Date(effectiveAt.getTime() + ANALYTICS_CAPTURE_INTERVAL_MS)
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

    services.logger.info({ nextDueAt }, 'analytics_captured')
  },
}
