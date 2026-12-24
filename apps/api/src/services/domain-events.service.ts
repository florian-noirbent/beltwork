import { and, asc, count, eq, inArray, isNotNull, isNull, lte, min, sql } from 'drizzle-orm'
import { startStopwatch } from '../clock.js'
import type { Tx } from '../db/client.js'
import {
  claimDomainEventRow,
  withStationLock,
  type ClaimedDomainEventRow,
} from '../db/row-locks.js'
import { domainEvents } from '../db/schema.js'
import type { DomainEventBacklog } from '../observability/app-metrics.js'
import type { AppServices } from '../types/api.js'
import {
  DEFAULT_DOMAIN_EVENT_RETRY_POLICY,
  decideAfterFailure,
  type DomainEventRetryPolicy,
} from './domain-events/retry-policy.js'
import type {
  DomainEventHandlerRegistry,
  RegisteredDomainEventHandler,
} from './domain-events/types.js'

type DomainEventDueRow = {
  id: string
  /** `next_attempt_at` after a failed attempt, otherwise `due_at`. */
  attemptAt: Date
}

/**
 * - `processed`: the handler committed, or the row was invalid and was deleted;
 * - `superseded`: another transaction handled, deleted, moved or claimed the row first;
 * - `retry_scheduled`: the handler threw and the event runs again later;
 * - `failed`: the handler threw on its last allowed attempt, and the event is parked.
 */
export type ProcessDomainEventResult =
  'processed' | 'not_due' | 'superseded' | 'retry_scheduled' | 'failed'

type ProcessDomainEventOptions = {
  retryPolicy?: DomainEventRetryPolicy
}

/** In characters. */
const MAX_LAST_ERROR_LENGTH = 2_000

/** For a row that is deleted because it cannot run. */
const UNRUNNABLE_EVENT_LOG = {
  unsupported: 'domain_event_unsupported_type',
  scope_mismatch: 'domain_event_scope_mismatch',
  invalid_payload: 'domain_event_invalid_payload',
} as const

/** The expression of `domain_events_pending_attempt_idx`. */
const attemptAtColumn = sql<Date>`coalesce(${domainEvents.nextAttemptAt}, ${domainEvents.dueAt})`

type EventState = Pick<ClaimedDomainEventRow, 'dueAt' | 'nextAttemptAt' | 'attempts' | 'failedAt'>

function resolveHandlerRegistry(services: AppServices): DomainEventHandlerRegistry<AppServices> {
  return services.domainEventHandlers ?? {}
}

function isPending(event: EventState): boolean {
  return event.failedAt === null
}

function attemptAtOf(event: EventState): Date {
  return event.nextAttemptAt ?? event.dueAt
}

function isNotDueYet(services: AppServices, event: EventState): boolean {
  return attemptAtOf(event).getTime() > services.clock.now().getTime()
}

function errorMessage(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error)
  return message.slice(0, MAX_LAST_ERROR_LENGTH)
}

/** Oldest attempt first. Parked events and events whose type has no handler are left out. */
export async function prefetchDueEventsWindow(
  services: AppServices,
  dueBefore: Date,
  limit = 200,
): Promise<DomainEventDueRow[]> {
  const eventTypes = Object.keys(resolveHandlerRegistry(services))
  if (eventTypes.length === 0) {
    return []
  }

  const clampedLimit = Math.max(1, Math.min(1_000, Math.floor(limit)))

  return services.db
    .select({
      id: domainEvents.id,
      attemptAt: attemptAtColumn.mapWith(domainEvents.dueAt),
    })
    .from(domainEvents)
    .where(
      and(
        inArray(domainEvents.eventType, eventTypes),
        isNull(domainEvents.failedAt),
        lte(attemptAtColumn, dueBefore),
      ),
    )
    .orderBy(asc(attemptAtColumn), asc(domainEvents.id))
    .limit(clampedLimit)
}

/** In the order of ADR-0003, section 5: the station lock first, then the event row. */
async function lockAndClaimEvent(
  tx: Tx,
  eventId: string,
  stationId: string | null,
): Promise<ClaimedDomainEventRow | undefined> {
  // A deleted station takes its events with it (`ON DELETE CASCADE`), so a missing station means a
  // missing event.
  if (stationId !== null && !(await withStationLock(tx, stationId))) {
    return undefined
  }

  return claimDomainEventRow(tx, eventId, stationId)
}

function bindHandler(
  handler: RegisteredDomainEventHandler<AppServices>,
  input: { tx: Tx; services: AppServices; event: ClaimedDomainEventRow; stationId: string | null },
): (() => Promise<void>) | 'scope_mismatch' | 'invalid_payload' {
  const { tx, services, event, stationId } = input
  const context = { tx, services, eventId: event.id, effectiveAt: event.dueAt }

  if (handler.scope === 'station') {
    if (stationId === null) {
      return 'scope_mismatch'
    }
    const handle = handler.preparePayload(event.payloadJson)
    return handle ? () => handle({ ...context, stationId }) : 'invalid_payload'
  }

  if (stationId !== null) {
    return 'scope_mismatch'
  }
  const handle = handler.preparePayload(event.payloadJson)
  return handle ? () => handle(context) : 'invalid_payload'
}

/**
 * Deletes the row when it cannot run (no handler, a handler of the other scope, an invalid
 * payload). Otherwise the handler deletes or reschedules its row.
 */
async function runClaimedEvent(
  services: AppServices,
  tx: Tx,
  event: ClaimedDomainEventRow,
  stationId: string | null,
): Promise<void> {
  const handler = resolveHandlerRegistry(services)[event.eventType]
  const bound = handler ? bindHandler(handler, { tx, services, event, stationId }) : 'unsupported'

  if (typeof bound === 'function') {
    await bound()
    return
  }

  services.logger.warn(
    { eventId: event.id, eventType: event.eventType },
    UNRUNNABLE_EVENT_LOG[bound],
  )
  await tx.delete(domainEvents).where(eq(domainEvents.id, event.id))
}

/**
 * Runs in a transaction of its own after the handler's has rolled back, with the same locks in the
 * same order. When the row changed in between, the failure belongs to a schedule that no longer
 * exists and is not recorded.
 */
async function recordFailedAttempt(
  services: AppServices,
  input: {
    attempted: ClaimedDomainEventRow
    stationId: string | null
    error: unknown
    retryPolicy: DomainEventRetryPolicy
  },
): Promise<ProcessDomainEventResult> {
  const { attempted, stationId, error, retryPolicy } = input
  const failedAt = services.clock.now()
  const lastError = errorMessage(error)

  return services.db.transaction(async (tx): Promise<ProcessDomainEventResult> => {
    const current = await lockAndClaimEvent(tx, attempted.id, stationId)
    const unchanged =
      current !== undefined &&
      isPending(current) &&
      current.attempts === attempted.attempts &&
      current.dueAt.getTime() === attempted.dueAt.getTime()
    if (!unchanged) {
      services.logger.info(
        { eventId: attempted.id, eventType: attempted.eventType, err: error },
        'domain_event_failure_superseded',
      )
      return 'superseded'
    }

    const outcome = decideAfterFailure(retryPolicy, current.attempts)
    const logFields = {
      eventId: attempted.id,
      eventType: attempted.eventType,
      attempts: outcome.attempts,
      err: error,
    }

    if (outcome.kind === 'park') {
      await tx
        .update(domainEvents)
        .set({ attempts: outcome.attempts, lastError, nextAttemptAt: null, failedAt })
        .where(eq(domainEvents.id, attempted.id))
      services.logger.error(logFields, 'domain_event_failed')
      return 'failed'
    }

    const nextAttemptAt = new Date(failedAt.getTime() + outcome.delayMs)
    await tx
      .update(domainEvents)
      .set({ attempts: outcome.attempts, lastError, nextAttemptAt })
      .where(eq(domainEvents.id, attempted.id))
    services.logger.warn({ ...logFields, nextAttemptAt }, 'domain_event_retry_scheduled')
    return 'retry_scheduled'
  })
}

/**
 * Runs the handler of one event in its own transaction.
 *
 * The handler gets the event's `due_at` as `effectiveAt`, however late it runs and on every
 * attempt.
 *
 * The scope and `station_id` never change, so they are read without a lock. The station lock then
 * comes before the claim of the event row (ADR-0003, section 5), so a command for the same station
 * runs strictly before or after the handler.
 *
 * When the handler throws, a second transaction records the failure and the next attempt, or parks
 * the event after the last one. An error before the row is claimed is not an attempt and is thrown
 * to the caller.
 */
export async function processDueDomainEventById(
  services: AppServices,
  eventId: string,
  options: ProcessDomainEventOptions = {},
): Promise<ProcessDomainEventResult> {
  const elapsedSeconds = startStopwatch()
  const run = await attemptDomainEvent(services, eventId, options)
  recordEventRun(services, eventId, run, elapsedSeconds())
  return run.result
}

type EventRun = {
  result: ProcessDomainEventResult
  /** `null` when its row was gone before it was read. */
  eventType: string | null
  /** Set when the row was claimed and its handler started. */
  started: {
    /** From the time the attempt fell due to the claim. */
    lagSeconds: number
    previousAttempts: number
  } | null
}

/** A retry or a park is logged by `recordFailedAttempt`. */
function recordEventRun(
  services: AppServices,
  eventId: string,
  run: EventRun,
  durationSeconds: number,
): void {
  const eventType = run.eventType ?? 'unknown'
  const { metrics } = services
  metrics.domainEventRuns.inc({ event_type: eventType, result: run.result })
  if (!run.started) {
    return
  }

  metrics.domainEventStartLag.observe({ event_type: eventType }, run.started.lagSeconds)
  metrics.domainEventDuration.observe(
    { event_type: eventType, result: run.result },
    durationSeconds,
  )
  if (run.result === 'processed') {
    services.logger.info(
      {
        eventId,
        eventType,
        previousAttempts: run.started.previousAttempts,
        lagMs: Math.round(run.started.lagSeconds * 1000),
        durationMs: Math.round(durationSeconds * 1000),
      },
      'domain_event_processed',
    )
  }
}

async function attemptDomainEvent(
  services: AppServices,
  eventId: string,
  options: ProcessDomainEventOptions,
): Promise<EventRun> {
  const [snapshot] = await services.db
    .select({
      eventType: domainEvents.eventType,
      scopeType: domainEvents.scopeType,
      stationId: domainEvents.stationId,
      dueAt: domainEvents.dueAt,
      nextAttemptAt: domainEvents.nextAttemptAt,
      attempts: domainEvents.attempts,
      failedAt: domainEvents.failedAt,
    })
    .from(domainEvents)
    .where(eq(domainEvents.id, eventId))
    .limit(1)

  if (!snapshot) {
    return { result: 'superseded', eventType: null, started: null }
  }

  const { eventType } = snapshot
  if (!isPending(snapshot)) {
    return { result: 'superseded', eventType, started: null }
  }

  if (isNotDueYet(services, snapshot)) {
    return { result: 'not_due', eventType, started: null }
  }

  // `domain_events_scope_chk` guarantees a station for a station-scoped row and none otherwise.
  const stationId = snapshot.scopeType === 'station' ? snapshot.stationId : null

  let attempted: ClaimedDomainEventRow | undefined
  let started: EventRun['started'] = null
  try {
    const result = await services.db.transaction(async (tx): Promise<ProcessDomainEventResult> => {
      const claimed = await lockAndClaimEvent(tx, eventId, stationId)
      if (!claimed || !isPending(claimed) || isNotDueYet(services, claimed)) {
        services.logger.debug({ eventId }, 'domain_event_superseded')
        return 'superseded'
      }

      attempted = claimed
      started = {
        lagSeconds: (services.clock.now().getTime() - attemptAtOf(claimed).getTime()) / 1000,
        previousAttempts: claimed.attempts,
      }
      await runClaimedEvent(services, tx, claimed, stationId)
      return 'processed'
    })
    return { result, eventType, started }
  } catch (error) {
    if (!attempted) {
      throw error
    }

    const result = await recordFailedAttempt(services, {
      attempted,
      stationId,
      error,
      retryPolicy: options.retryPolicy ?? DEFAULT_DOMAIN_EVENT_RETRY_POLICY,
    })
    return { result, eventType, started }
  }
}

export async function processDueDomainEventsOnce(
  services: AppServices,
  limit = 50,
  options: ProcessDomainEventOptions = {},
): Promise<number> {
  const dueEvents = await prefetchDueEventsWindow(services, services.clock.now(), limit)
  let processedCount = 0

  for (const event of dueEvents) {
    const result = await processDueDomainEventById(services, event.id, options)
    if (result === 'processed') {
      processedCount += 1
    }
  }

  return processedCount
}

/** Every event type counts, also one without a handler, which no agent ever selects. */
export async function readDomainEventBacklog(services: AppServices): Promise<DomainEventBacklog> {
  const now = services.clock.now()
  const [due] = await services.db
    .select({ count: count(), oldest: min(attemptAtColumn).mapWith(domainEvents.dueAt) })
    .from(domainEvents)
    .where(and(isNull(domainEvents.failedAt), lte(attemptAtColumn, now)))
  const [failed] = await services.db
    .select({ count: count() })
    .from(domainEvents)
    .where(isNotNull(domainEvents.failedAt))

  const oldest = due?.oldest ?? null
  return {
    dueCount: due?.count ?? 0,
    oldestDueAgeSeconds: oldest ? Math.max(0, (now.getTime() - oldest.getTime()) / 1000) : 0,
    failedCount: failed?.count ?? 0,
  }
}
