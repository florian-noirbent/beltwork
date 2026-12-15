import { and, asc, eq, inArray, isNull, lte } from 'drizzle-orm'
import { withStationLock } from '../db/row-locks.js'
import { domainEvents } from '../db/schema.js'
import type { AppServices } from '../types/api.js'
import type {
  DomainEventHandlerRegistry,
  RegisteredDomainEventHandler,
} from './domain-events/types.js'

type DomainEventDueRow = {
  id: string
  dueAt: Date
}

export type ProcessDomainEventResult = 'processed' | 'missing' | 'not_due'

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

/**
 * Runs the handler of one domain event in its own transaction. The handler gets the event's
 * `due_at` as `effectiveAt`, whatever the time is when it runs; the services' clock is read only
 * to check that the event is due. An event whose `due_at` is still after the clock time is left
 * untouched. Events with no station, no handler or an invalid payload are logged and deleted.
 *
 * Lock order (ADR-0003). The event's `station_id` never changes, so it is read without a lock.
 * The first statement of the transaction then takes the station lock with `withStationLock`, and
 * only after it the event row is read again, run and deleted. A command for the same station, a
 * recall that deletes this event for example, therefore runs strictly before or after the
 * handler, and the two cannot deadlock. If the row is gone or no longer due once the station lock
 * is held, another transaction changed it while this one waited, and nothing runs.
 *
 * @param services App services.
 * @param eventId Event to process.
 * @returns `processed`, `missing` when the row is gone, or `not_due` when its `due_at` is after
 *   the clock time.
 */
export async function processDueDomainEventById(
  services: AppServices,
  eventId: string,
): Promise<ProcessDomainEventResult> {
  const registry = resolveHandlerRegistry(services)

  const [eventRow] = await services.db
    .select({
      id: domainEvents.id,
      stationId: domainEvents.stationId,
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

  const stationId = eventRow.stationId
  if (!stationId) {
    services.logger.warn({ eventId: eventRow.id }, 'domain_event_invalid_station_id')
    await deleteDomainEventById(services, eventRow.id)
    return 'processed'
  }

  return services.db.transaction(async (tx): Promise<ProcessDomainEventResult> => {
    // A deleted station takes its events with it (`ON DELETE CASCADE`), so the read below finds
    // nothing when the station is gone.
    await withStationLock(tx, stationId)

    const [lockedEvent] = await tx
      .select({
        id: domainEvents.id,
        eventType: domainEvents.eventType,
        payloadJson: domainEvents.payloadJson,
        dueAt: domainEvents.dueAt,
      })
      .from(domainEvents)
      .where(and(eq(domainEvents.id, eventRow.id), eq(domainEvents.stationId, stationId)))
      .limit(1)

    if (!lockedEvent) {
      return 'missing'
    }

    if (isNotDueYet(services, lockedEvent.dueAt)) {
      return 'not_due'
    }

    const handler = resolveHandler(registry, lockedEvent.eventType)
    if (!handler) {
      services.logger.warn(
        { eventId: lockedEvent.id, eventType: lockedEvent.eventType },
        'domain_event_unsupported_type',
      )
      await tx.delete(domainEvents).where(eq(domainEvents.id, lockedEvent.id))
      return 'processed'
    }

    const handleEvent = handler.preparePayload(lockedEvent.payloadJson)
    if (!handleEvent) {
      services.logger.warn({ eventId: lockedEvent.id }, 'domain_event_invalid_payload')
      await tx.delete(domainEvents).where(eq(domainEvents.id, lockedEvent.id))
      return 'processed'
    }

    await handleEvent({
      tx,
      services,
      eventId: lockedEvent.id,
      stationId,
      effectiveAt: lockedEvent.dueAt,
    })
    return 'processed'
  })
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
    const result = await processDueDomainEventById(services, event.id)
    if (result === 'processed') {
      processedCount += 1
    }
  }

  return processedCount
}
