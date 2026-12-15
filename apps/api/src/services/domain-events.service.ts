import { and, asc, eq, inArray, isNull, lte, sql } from 'drizzle-orm'
import type { Tx } from '../db/client.js'
import {
  claimDomainEventRow,
  withStationLock,
  type ClaimedDomainEventRow,
} from '../db/row-locks.js'
import { domainEvents } from '../db/schema.js'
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

/** An event the agent may run, and the instant of its next attempt. */
export type DomainEventDueRow = {
  id: string
  /** `next_attempt_at` after a failed attempt, otherwise `due_at`. */
  attemptAt: Date
}

/**
 * Outcome of one call of `processDueDomainEventById`:
 *
 * - `processed`: the handler ran and committed, or the row was invalid and was deleted;
 * - `not_due`: the next attempt is still after the clock time, and nothing changed;
 * - `superseded`: the row was gone, no longer pending, moved to a later time or claimed by another
 *   worker by the time this one reached it, and nothing ran;
 * - `retry_scheduled`: the handler threw, its changes rolled back and the event runs again later;
 * - `failed`: the handler threw on its last allowed attempt, and the event is parked.
 */
export type ProcessDomainEventResult =
  'processed' | 'not_due' | 'superseded' | 'retry_scheduled' | 'failed'

export type ProcessDomainEventOptions = {
  /** How a failing handler is retried. Defaults to `DEFAULT_DOMAIN_EVENT_RETRY_POLICY`. */
  retryPolicy?: DomainEventRetryPolicy
}

/** Longest `last_error` stored, in characters. */
const MAX_LAST_ERROR_LENGTH = 2_000

/** Log message of a row that is deleted because it cannot run, by reason. */
const UNRUNNABLE_EVENT_LOG = {
  unsupported: 'domain_event_unsupported_type',
  scope_mismatch: 'domain_event_scope_mismatch',
  invalid_payload: 'domain_event_invalid_payload',
} as const

/** `coalesce(next_attempt_at, due_at)`: the expression of `domain_events_pending_attempt_idx`. */
const attemptAtColumn = sql<Date>`coalesce(${domainEvents.nextAttemptAt}, ${domainEvents.dueAt})`

/** The processing columns of an event row, as read without a lock or claimed. */
type EventState = Pick<
  ClaimedDomainEventRow,
  'dueAt' | 'nextAttemptAt' | 'attempts' | 'processedAt' | 'failedAt'
>

function resolveHandlerRegistry(services: AppServices): DomainEventHandlerRegistry<AppServices> {
  return services.domainEventHandlers ?? {}
}

/** Whether the row still waits to be processed: not processed and not parked. */
function isPending(event: EventState): boolean {
  return event.processedAt === null && event.failedAt === null
}

function attemptAtOf(event: EventState): Date {
  return event.nextAttemptAt ?? event.dueAt
}

/** Whether an event's next attempt is still after the services' clock time. */
function isNotDueYet(services: AppServices, event: EventState): boolean {
  return attemptAtOf(event).getTime() > services.clock.now().getTime()
}

function errorMessage(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error)
  return message.slice(0, MAX_LAST_ERROR_LENGTH)
}

/**
 * Lists the pending events whose next attempt is at or before `dueBefore`, oldest attempt first.
 * Parked events and events whose type has no registered handler are left out.
 *
 * @param services App services.
 * @param dueBefore Latest attempt time to include.
 * @param limit Most rows to return, clamped to 1 to 1000.
 * @returns Event ids with the time of their next attempt.
 */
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
        isNull(domainEvents.processedAt),
        isNull(domainEvents.failedAt),
        lte(attemptAtColumn, dueBefore),
      ),
    )
    .orderBy(asc(attemptAtColumn), asc(domainEvents.id))
    .limit(clampedLimit)
}

/**
 * Takes the locks of one event in the order of ADR-0003, section 5: the station lock first for a
 * station-scoped event, then the event row with `claimDomainEventRow`.
 *
 * @param tx Transaction that does the work.
 * @param eventId Event to claim.
 * @param stationId The event's station, or `null` for a world-scoped event.
 * @returns The claimed row, or `undefined` when the station or the row is gone or the row is held.
 */
async function lockAndClaimEvent(
  tx: Tx,
  eventId: string,
  stationId: string | null,
): Promise<ClaimedDomainEventRow | undefined> {
  // A deleted station takes its events with it (`ON DELETE CASCADE`), so a missing station means
  // a missing event.
  if (stationId !== null && !(await withStationLock(tx, stationId))) {
    return undefined
  }

  return claimDomainEventRow(tx, eventId, stationId)
}

/**
 * Binds the handler of a claimed row to its payload and context.
 *
 * @returns The bound handler, or why the row cannot run: its handler has the other scope, or its
 *   payload is invalid.
 */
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
 * Runs the handler of a claimed event, or deletes the row when it cannot run (no handler, a
 * handler of the other scope, an invalid payload). The handler itself deletes or reschedules its
 * row.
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
 * Records a failed attempt, in a transaction of its own that runs after the handler's transaction
 * has rolled back. It takes the same locks in the same order as the attempt (the station lock,
 * then the event row) before it writes the row. If the row changed in between (deleted, moved or
 * reset by another transaction), the failure belongs to a schedule that no longer exists and is
 * not recorded.
 *
 * @returns `retry_scheduled`, `failed` when the event is parked, or `superseded`.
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
 * Runs the handler of one domain event in its own transaction. The handler gets the event's
 * `due_at` as `effectiveAt`, whatever the time is when it runs, and on every attempt; the
 * services' clock is read only to check that the event is due and to date a failure.
 *
 * Lock order (ADR-0003, section 5). The event's scope and `station_id` never change, so they are
 * read without a lock. For a station-scoped event the transaction then takes the station lock
 * with `withStationLock`, and only after it claims the event row with `claimDomainEventRow`. A
 * command for the same station, a recall that deletes this event for example, therefore runs
 * strictly before or after the handler, and the two cannot deadlock. A world-scoped event has no
 * station: its row is claimed directly, and its handler must not lock a station.
 *
 * If the claimed row is gone, no longer pending or now due after the clock time, another
 * transaction handled, deleted or moved it while this one waited: the event is superseded, the
 * transaction commits and nothing runs.
 *
 * If the handler throws, its transaction rolls back, and a second transaction takes the same locks
 * again and records the failure: `attempts`, `last_error` and a `next_attempt_at` after a delay
 * that grows with each attempt, or `failed_at` once the policy's last attempt has failed. A parked
 * event is never selected again. An error before the row is claimed (the database is unreachable,
 * for example) is not an attempt and is thrown to the caller.
 *
 * @param services App services.
 * @param eventId Event to process.
 * @param options Retry policy.
 * @returns What happened, as described on `ProcessDomainEventResult`.
 */
export async function processDueDomainEventById(
  services: AppServices,
  eventId: string,
  options: ProcessDomainEventOptions = {},
): Promise<ProcessDomainEventResult> {
  const [snapshot] = await services.db
    .select({
      scopeType: domainEvents.scopeType,
      stationId: domainEvents.stationId,
      dueAt: domainEvents.dueAt,
      nextAttemptAt: domainEvents.nextAttemptAt,
      attempts: domainEvents.attempts,
      processedAt: domainEvents.processedAt,
      failedAt: domainEvents.failedAt,
    })
    .from(domainEvents)
    .where(eq(domainEvents.id, eventId))
    .limit(1)

  if (!snapshot || !isPending(snapshot)) {
    return 'superseded'
  }

  if (isNotDueYet(services, snapshot)) {
    return 'not_due'
  }

  // `domain_events_scope_chk` guarantees a station for a station-scoped row and none otherwise.
  const stationId = snapshot.scopeType === 'station' ? snapshot.stationId : null

  let attempted: ClaimedDomainEventRow | undefined
  try {
    return await services.db.transaction(async (tx): Promise<ProcessDomainEventResult> => {
      const claimed = await lockAndClaimEvent(tx, eventId, stationId)
      if (!claimed || !isPending(claimed) || isNotDueYet(services, claimed)) {
        services.logger.debug({ eventId }, 'domain_event_superseded')
        return 'superseded'
      }

      attempted = claimed
      await runClaimedEvent(services, tx, claimed, stationId)
      return 'processed'
    })
  } catch (error) {
    if (!attempted) {
      throw error
    }

    return recordFailedAttempt(services, {
      attempted,
      stationId,
      error,
      retryPolicy: options.retryPolicy ?? DEFAULT_DOMAIN_EVENT_RETRY_POLICY,
    })
  }
}

/**
 * Processes, once, the events that are due at the services' clock time, oldest attempt first.
 *
 * @param services App services.
 * @param limit Most events to process.
 * @param options Retry policy.
 * @returns Number of events processed.
 */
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
