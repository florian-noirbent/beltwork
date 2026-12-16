import { z } from 'zod'
import type { AppServices } from '../../../types/api.js'
import { settleEventStation } from '../settle-before-handling.js'
import type { DomainEventHandlerDefinition } from '../types.js'

/** The wake payload is an empty object: the station and the due time are columns of the row. */
const stationWakePayloadSchema = z.object({})

/** Payload of `station.wake.v1`, which carries nothing. */
export type StationWakePayload = Record<string, never>

/**
 * Handler of `station.wake.v1`, the one wake event of a station (ADR-0003, section 3). It settles
 * the station with no command at the row's `due_at`, so time-based changes such as a completed
 * upgrade reach the journal on time while the owner is away. It does not delete its row: step 5 of
 * the settle has already moved it to the station's next wake instant (`nextWakeAt`), which is
 * later than `due_at`, or deleted it when there is none. A late, repeated or outdated wake settles to the same state.
 */
export const stationWakeEventHandler: DomainEventHandlerDefinition<
  StationWakePayload,
  AppServices
> = {
  parsePayload: (payloadJson) =>
    stationWakePayloadSchema.safeParse(payloadJson).success ? {} : null,
  handle: settleEventStation,
}
