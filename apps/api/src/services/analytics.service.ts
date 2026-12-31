import { journalEntryMatchOfGoal } from '../application/objectives/objective-progress.js'
import { and, eq, isNotNull } from 'drizzle-orm'
import type { Tx } from '../db/client.js'
import { lockPlayerRowForDeletion } from '../db/row-locks.js'
import { domainEvents } from '../db/schema.js'
import {
  captureAnalytics,
  detachAnalyticsPlayer,
  type AnalyticsMilestone,
} from '../infra/analytics-capture.js'
import type { AppServices } from '../types/api.js'
import { WORLD_EVENT_SCOPE } from './domain-events/event-scope.js'

/** There is one row of it, whose `idempotency_key` is the event type itself. */
export const ANALYTICS_CAPTURE_EVENT_TYPE = 'world.analytics.capture.v1'

export const ANALYTICS_CAPTURE_INTERVAL_MS = 60 * 60 * 1000

export type AnalyticsScheduleReport = {
  captureEvent: 'created' | 'restarted' | 'existing'
}

/** The first session goals, then the steps that open the contracts. */
export function analyticsMilestonesOf(
  catalog: AppServices['catalog'],
): readonly AnalyticsMilestone[] {
  const { objectives, contract_steps: contractSteps } = catalog.config.objectives
  return [...objectives, ...contractSteps].map(({ id, title, goal }) => ({
    id,
    title,
    match: journalEntryMatchOfGoal(goal),
  }))
}

/**
 * Keeps the statistics of a player who is about to be deleted, without the link to them. In a
 * savepoint: a statistic that fails never keeps an account from its deletion. The next hourly capture
 * then cuts the link.
 */
export async function captureDeletedPlayer(
  services: Pick<AppServices, 'catalog' | 'clock' | 'logger'>,
  tx: Tx,
  playerId: string,
): Promise<void> {
  const at = services.clock.now()
  try {
    await tx.transaction(async (savepoint) => {
      // A request of the player at the same time waits here, and then records nothing.
      await lockPlayerRowForDeletion(savepoint, playerId)
      await captureAnalytics(savepoint, {
        at,
        playerId,
        milestones: analyticsMilestonesOf(services.catalog),
      })
      await detachAnalyticsPlayer(savepoint, playerId, at)
    })
  } catch (error) {
    services.logger.warn({ err: error }, 'analytics_of_deleted_player_not_captured')
  }
}

/**
 * Due at once. Of an existing row it only lets one that was parked after repeated failures try again.
 * The unique index on `domain_events.idempotency_key` keeps the world at one row when two runs overlap.
 */
export async function ensureAnalyticsCaptureScheduled(
  services: Pick<AppServices, 'db'>,
): Promise<AnalyticsScheduleReport> {
  const created = await services.db
    .insert(domainEvents)
    .values({
      ...WORLD_EVENT_SCOPE,
      eventType: ANALYTICS_CAPTURE_EVENT_TYPE,
      payloadJson: {},
      idempotencyKey: ANALYTICS_CAPTURE_EVENT_TYPE,
    })
    .onConflictDoNothing({ target: domainEvents.idempotencyKey })
    .returning({ id: domainEvents.id })
  if (created.length > 0) {
    return { captureEvent: 'created' }
  }
  const restarted = await services.db
    .update(domainEvents)
    .set({ attempts: 0, nextAttemptAt: null, failedAt: null })
    .where(
      and(
        eq(domainEvents.idempotencyKey, ANALYTICS_CAPTURE_EVENT_TYPE),
        isNotNull(domainEvents.failedAt),
      ),
    )
    .returning({ id: domainEvents.id })
  return { captureEvent: restarted.length > 0 ? 'restarted' : 'existing' }
}

export function describeAnalyticsScheduleReport(report: AnalyticsScheduleReport): string {
  switch (report.captureEvent) {
    case 'created':
      return 'Analytics: scheduled the capture event.'
    case 'restarted':
      return 'Analytics: the capture event had failed for good, it runs again.'
    case 'existing':
      return 'Analytics: nothing to schedule, the capture event exists.'
  }
}
