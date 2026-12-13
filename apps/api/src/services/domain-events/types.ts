import type { Tx } from '../../db/client.js'

/**
 * Data every domain event handler receives, apart from its parsed payload.
 */
export type DomainEventContext<TServices = unknown> = {
  tx: Tx
  services: TServices
  eventId: string
  stationId: string
  /**
   * The instant the event takes effect: its `due_at`, never the time the worker runs. Handlers
   * date everything they write with it (phase starts and finishes, journal entries,
   * `last_simulated_at`), so an event processed late gives the same result as one processed on
   * time.
   */
  effectiveAt: Date
}

export type DomainEventHandlerInput<
  TPayload,
  TServices = unknown,
> = DomainEventContext<TServices> & {
  payload: TPayload
}

/**
 * Handler for one event type, written against its own payload type.
 */
export type DomainEventHandlerDefinition<TPayload, TServices = unknown> = {
  requiresStationLock: boolean
  parsePayload: (payloadJson: unknown) => TPayload | null
  handle: (input: DomainEventHandlerInput<TPayload, TServices>) => Promise<void>
}

/**
 * Registry entry for one event type. The payload type is hidden: `preparePayload` parses the raw
 * payload and returns the handler bound to it, or `null` when the payload is invalid. This lets
 * handlers with different payload types share one registry without `any` or casts.
 */
export type RegisteredDomainEventHandler<TServices = unknown> = {
  requiresStationLock: boolean
  preparePayload: (
    payloadJson: unknown,
  ) => ((context: DomainEventContext<TServices>) => Promise<void>) | null
}

export type DomainEventHandlerRegistry<TServices = unknown> = Record<
  string,
  RegisteredDomainEventHandler<TServices>
>

/**
 * Wraps a handler definition into a registry entry.
 *
 * @param definition Handler written against its own payload type.
 * @returns Registry entry that parses the payload before handling the event.
 */
export function registerDomainEventHandler<TPayload, TServices>(
  definition: DomainEventHandlerDefinition<TPayload, TServices>,
): RegisteredDomainEventHandler<TServices> {
  return {
    requiresStationLock: definition.requiresStationLock,
    preparePayload(payloadJson) {
      const payload = definition.parsePayload(payloadJson)
      if (payload === null) {
        return null
      }

      return (context) => definition.handle({ ...context, payload })
    },
  }
}
