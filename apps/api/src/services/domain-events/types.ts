import type { Tx } from '../../db/client.js'

/**
 * A `station` event runs under its station's lock, a `world` event without one (ADR-0003, section
 * 5).
 */
type DomainEventScopeType = 'station' | 'world'

/**
 * The handler holds no station lock and must never take one: it may only lock rows further down the
 * lock order of ADR-0003.
 */
type WorldDomainEventContext<TServices = unknown> = {
  tx: Tx
  services: TServices
  eventId: string
  /**
   * The event's `due_at`, never the time the worker runs, and the same on every attempt. Handlers
   * date everything they write with it, so a late event gives the same result as one on time.
   */
  effectiveAt: Date
}

/** The processor holds the station lock and has claimed the event row. */
export type StationDomainEventContext<TServices = unknown> = WorldDomainEventContext<TServices> & {
  stationId: string
}

type DomainEventContextOf<
  TScope extends DomainEventScopeType,
  TServices = unknown,
> = TScope extends 'station'
  ? StationDomainEventContext<TServices>
  : WorldDomainEventContext<TServices>

/**
 * A handler throws to report a failure: its transaction rolls back and the processor schedules a
 * retry.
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
 * Hides the payload type, so that handlers with different payloads share one registry without
 * casts. `preparePayload` gives `null` for an invalid payload.
 */
type ScopedRegisteredDomainEventHandler<TScope extends DomainEventScopeType, TServices> = {
  scope: TScope
  preparePayload: (
    payloadJson: unknown,
  ) => ((context: DomainEventContextOf<TScope, TServices>) => Promise<void>) | null
}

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

export function registerStationDomainEventHandler<TPayload, TServices>(
  definition: DomainEventHandlerDefinition<TPayload, TServices, 'station'>,
): RegisteredDomainEventHandler<TServices> {
  return bindPayload('station', definition)
}

/** The handler must not take a station lock. */
export function registerWorldDomainEventHandler<TPayload, TServices>(
  definition: DomainEventHandlerDefinition<TPayload, TServices, 'world'>,
): RegisteredDomainEventHandler<TServices> {
  return bindPayload('world', definition)
}
