import type { Tx } from '../../db/client.js'

/**
 * What an event applies to (`domain_events.scope_type`). A `station` event runs under its
 * station's lock; a `world` event belongs to no station and runs without one (ADR-0003,
 * section 5).
 */
export type DomainEventScopeType = 'station' | 'world'

/**
 * Data every world-scoped event handler receives, apart from its parsed payload. A world-scoped
 * handler holds no station lock and must never take one: it may only lock rows further down the
 * lock order of ADR-0003, such as contract week rows.
 */
export type WorldDomainEventContext<TServices = unknown> = {
  tx: Tx
  services: TServices
  eventId: string
  /**
   * The instant the event takes effect: its `due_at`, never the time the worker runs. Handlers
   * date everything they write with it (phase starts and finishes, journal entries,
   * `last_simulated_at`), so an event processed late gives the same result as one processed on
   * time. A retried event keeps its `due_at`, so every attempt runs with the same instant.
   */
  effectiveAt: Date
}

/**
 * Data every station-scoped event handler receives, apart from its parsed payload. The processor
 * has taken the station lock and claimed the event row before the handler runs.
 */
export type StationDomainEventContext<TServices = unknown> = WorldDomainEventContext<TServices> & {
  stationId: string
}

/** Context of a handler of the given scope. */
export type DomainEventContextOf<
  TScope extends DomainEventScopeType,
  TServices = unknown,
> = TScope extends 'station'
  ? StationDomainEventContext<TServices>
  : WorldDomainEventContext<TServices>

/**
 * Handler for one event type of the given scope, written against its own payload type. A handler
 * throws to report a failure: its transaction rolls back and the processor schedules a retry.
 */
export type DomainEventHandlerDefinition<
  TPayload,
  TServices = unknown,
  TScope extends DomainEventScopeType = 'station',
> = {
  parsePayload: (payloadJson: unknown) => TPayload | null
  handle: (input: DomainEventContextOf<TScope, TServices> & { payload: TPayload }) => Promise<void>
}

/**
 * Registry entry for one event type of the given scope. The payload type is hidden:
 * `preparePayload` parses the raw payload and returns the handler bound to it, or `null` when the
 * payload is invalid. This lets handlers with different payload types share one registry without
 * `any` or casts.
 */
type ScopedRegisteredDomainEventHandler<TScope extends DomainEventScopeType, TServices> = {
  scope: TScope
  preparePayload: (
    payloadJson: unknown,
  ) => ((context: DomainEventContextOf<TScope, TServices>) => Promise<void>) | null
}

/** Registry entry for one event type, station-scoped or world-scoped. */
export type RegisteredDomainEventHandler<TServices = unknown> =
  | ScopedRegisteredDomainEventHandler<'station', TServices>
  | ScopedRegisteredDomainEventHandler<'world', TServices>

export type DomainEventHandlerRegistry<TServices = unknown> = Record<
  string,
  RegisteredDomainEventHandler<TServices>
>

function bindPayload<TPayload, TServices, TScope extends DomainEventScopeType>(
  scope: TScope,
  definition: DomainEventHandlerDefinition<TPayload, TServices, TScope>,
): ScopedRegisteredDomainEventHandler<TScope, TServices> {
  return {
    scope,
    preparePayload(payloadJson) {
      const payload = definition.parsePayload(payloadJson)
      if (payload === null) {
        return null
      }

      return (context) => definition.handle({ ...context, payload })
    },
  }
}

/**
 * Wraps a station-scoped handler definition into a registry entry. The processor runs it under
 * the station lock of the event's `station_id`.
 *
 * @param definition Handler written against its own payload type.
 * @returns Registry entry that parses the payload before handling the event.
 */
export function registerStationDomainEventHandler<TPayload, TServices>(
  definition: DomainEventHandlerDefinition<TPayload, TServices, 'station'>,
): RegisteredDomainEventHandler<TServices> {
  return bindPayload('station', definition)
}

/**
 * Wraps a world-scoped handler definition into a registry entry. The processor claims the event
 * row directly, with no station lock, and the handler must not take one.
 *
 * @param definition Handler written against its own payload type.
 * @returns Registry entry that parses the payload before handling the event.
 */
export function registerWorldDomainEventHandler<TPayload, TServices>(
  definition: DomainEventHandlerDefinition<TPayload, TServices, 'world'>,
): RegisteredDomainEventHandler<TServices> {
  return bindPayload('world', definition)
}
