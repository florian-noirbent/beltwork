import { and, asc, eq, inArray, isNull, lte, sql } from 'drizzle-orm'
import { domainEvents, simulationLocks } from '../db/schema.js'
import type { AppServices } from '../types/api.js'
import type {
  DomainEventHandlerRegistry,
  RegisteredDomainEventHandler,
} from './domain-events/types.js'

export const DEFAULT_STATION_LOCK_LEASE_MS = 30_000

type DomainEventDueRow = {
  id: string
  dueAt: Date
}

export type ProcessDomainEventResult = 'processed' | 'missing' | 'lock_contended' | 'not_due'

type ProcessDueDomainEventByIdOptions = {
  lockedBy: string
  lockLeaseMs?: number
}

type StationLeaseLockInput = {
  stationId: string
  lockedBy: string
  now: Date
  leaseMs: number
}

function resolveHandlerRegistry(services: AppServices): DomainEventHandlerRegistry<AppServices> {
  return services.domainEventHandlers ?? {}
}

function resolveHandler(
  registry: DomainEventHandlerRegistry<AppServices>,
  eventType: string,
): RegisteredDomainEventHandler<AppServices> | undefined {
  return registry[eventType]
}

async function deleteDomainEventById(services: AppServices, eventId: string): Promise<void> {
  await services.db.delete(domainEvents).where(eq(domainEvents.id, eventId))
}

/** Whether an event's `due_at` is still after the services' clock time. */
function isNotDueYet(services: AppServices, dueAt: Date): boolean {
  return dueAt.getTime() > services.clock.now().getTime()
}

function lockLeaseMsFromOptions(options: ProcessDueDomainEventByIdOptions): number {
  const leaseMs = options.lockLeaseMs ?? DEFAULT_STATION_LOCK_LEASE_MS
  return Math.max(1_000, leaseMs)
}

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
      dueAt: domainEvents.dueAt,
    })
    .from(domainEvents)
    .where(
      and(
        inArray(domainEvents.eventType, eventTypes),
        isNull(domainEvents.processedAt),
        lte(domainEvents.dueAt, dueBefore),
      ),
    )
    .orderBy(asc(domainEvents.dueAt), asc(domainEvents.id))
    .limit(clampedLimit)
}

export async function acquireStationLeaseLock(
  services: AppServices,
  input: StationLeaseLockInput,
): Promise<boolean> {
  const expiresAt = new Date(input.now.getTime() + input.leaseMs)
  const queryResult = (await services.db.execute(sql`
    insert into simulation_locks ("station_id", "locked_by", "locked_at", "expires_at")
    values (${input.stationId}, ${input.lockedBy}, ${input.now}, ${expiresAt})
    on conflict ("station_id") do update
      set "locked_by" = excluded."locked_by",
          "locked_at" = excluded."locked_at",
          "expires_at" = excluded."expires_at"
    where simulation_locks."expires_at" <= ${input.now}
    returning "station_id"
  `)) as { rows?: unknown[] }

  return (queryResult.rows?.length ?? 0) > 0
}

export async function releaseStationLeaseLock(
  services: AppServices,
  stationId: string,
  lockedBy: string,
): Promise<boolean> {
  const releasedRows = await services.db
    .delete(simulationLocks)
    .where(and(eq(simulationLocks.stationId, stationId), eq(simulationLocks.lockedBy, lockedBy)))
    .returning({
      stationId: simulationLocks.stationId,
    })

  return releasedRows.length > 0
}

/**
 * Runs the handler of one domain event in its own transaction. The handler gets the event's
 * `due_at` as `effectiveAt`, whatever the time is when it runs; the services' clock is read only
 * to check that the event is due and for the station lease. An event whose `due_at` is still after
 * the clock time is left untouched. Events with no station, no handler or an invalid payload are
 * logged and deleted.
 *
 * @param services App services.
 * @param eventId Event to process.
 * @param options Lease owner and duration.
 * @returns `processed`, `missing` when the row is gone, `not_due` when its `due_at` is after the
 *   clock time, or `lock_contended` when another worker holds the station lease.
 */
export async function processDueDomainEventById(
  services: AppServices,
  eventId: string,
  options: ProcessDueDomainEventByIdOptions,
): Promise<ProcessDomainEventResult> {
  const registry = resolveHandlerRegistry(services)

  const [eventRow] = await services.db
    .select({
      id: domainEvents.id,
      stationId: domainEvents.stationId,
      eventType: domainEvents.eventType,
      dueAt: domainEvents.dueAt,
    })
    .from(domainEvents)
    .where(eq(domainEvents.id, eventId))
    .limit(1)

  if (!eventRow) {
    return 'missing'
  }

  if (isNotDueYet(services, eventRow.dueAt)) {
    return 'not_due'
  }

  if (!eventRow.stationId) {
    services.logger.warn({ eventId: eventRow.id }, 'domain_event_invalid_station_id')
    await deleteDomainEventById(services, eventRow.id)
    return 'processed'
  }

  const handler = resolveHandler(registry, eventRow.eventType)
  if (!handler) {
    services.logger.warn(
      { eventId: eventRow.id, eventType: eventRow.eventType },
      'domain_event_unsupported_type',
    )
    await deleteDomainEventById(services, eventRow.id)
    return 'processed'
  }

  const stationId = eventRow.stationId
  const requiresStationLock = handler.requiresStationLock
  let lockAcquired = false

  if (requiresStationLock) {
    lockAcquired = await acquireStationLeaseLock(services, {
      stationId,
      lockedBy: options.lockedBy,
      now: services.clock.now(),
      leaseMs: lockLeaseMsFromOptions(options),
    })

    if (!lockAcquired) {
      return 'lock_contended'
    }
  }

  let result: ProcessDomainEventResult = 'processed'
  try {
    await services.db.transaction(async (tx) => {
      const [lockedEvent] = await tx
        .select({
          id: domainEvents.id,
          stationId: domainEvents.stationId,
          eventType: domainEvents.eventType,
          payloadJson: domainEvents.payloadJson,
          dueAt: domainEvents.dueAt,
        })
        .from(domainEvents)
        .where(eq(domainEvents.id, eventRow.id))
        .limit(1)

      if (!lockedEvent) {
        return
      }

      if (isNotDueYet(services, lockedEvent.dueAt)) {
        result = 'not_due'
        return
      }

      if (!lockedEvent.stationId) {
        services.logger.warn({ eventId: lockedEvent.id }, 'domain_event_invalid_station_id')
        await tx.delete(domainEvents).where(eq(domainEvents.id, lockedEvent.id))
        return
      }

      const lockedHandler = resolveHandler(registry, lockedEvent.eventType)
      if (!lockedHandler) {
        services.logger.warn(
          { eventId: lockedEvent.id, eventType: lockedEvent.eventType },
          'domain_event_unsupported_type',
        )
        await tx.delete(domainEvents).where(eq(domainEvents.id, lockedEvent.id))
        return
      }

      const handleEvent = lockedHandler.preparePayload(lockedEvent.payloadJson)
      if (!handleEvent) {
        services.logger.warn({ eventId: lockedEvent.id }, 'domain_event_invalid_payload')
        await tx.delete(domainEvents).where(eq(domainEvents.id, lockedEvent.id))
        return
      }

      await handleEvent({
        tx,
        services,
        eventId: lockedEvent.id,
        stationId: lockedEvent.stationId,
        effectiveAt: lockedEvent.dueAt,
      })
    })
  } finally {
    if (lockAcquired) {
      await releaseStationLeaseLock(services, stationId, options.lockedBy)
    }
  }

  return result
}

/**
 * Processes, once, the events that are due at the services' clock time, oldest first.
 *
 * @param services App services.
 * @param limit Most events to process.
 * @returns Number of events processed.
 */
export async function processDueDomainEventsOnce(
  services: AppServices,
  limit = 50,
): Promise<number> {
  const dueEvents = await prefetchDueEventsWindow(services, services.clock.now(), limit)
  let processedCount = 0

  for (const event of dueEvents) {
    const result = await processDueDomainEventById(services, event.id, {
      lockedBy: `domain-events-once:${process.pid}`,
    })
    if (result === 'processed') {
      processedCount += 1
    }
  }

  return processedCount
}
