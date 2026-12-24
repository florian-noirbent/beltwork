import { z } from 'zod'
import { isStationHidden } from '../../../infra/station-activity.js'
import { mapRules } from '../../../map/config.js'
import type { AppServices } from '../../../types/api.js'
import { deleteDomainEvent } from '../game-domain-event-utils.js'
import { settleEventStation } from '../settle-before-handling.js'
import type { DomainEventHandlerDefinition } from '../types.js'

const stationWakePayloadSchema = z.object({})

type StationWakePayload = Record<string, never>

/**
 * The one wake event of a station (ADR-0003, section 3). It settles the station at the row's
 * `due_at`, so time-based changes reach the journal while the owner is away. The settle itself has
 * already moved or deleted the row.
 *
 * For a hidden station (`isStationHidden`) it only deletes the row, so the worker spends nothing on
 * it. When the player comes back, a settle catches up on the whole absence and
 * `returnHiddenStation` schedules the wake again.
 */
export const stationWakeEventHandler: DomainEventHandlerDefinition<
  StationWakePayload,
  AppServices
> = {
  parsePayload: (payloadJson) =>
    stationWakePayloadSchema.safeParse(payloadJson).success ? {} : null,
  async handle(input) {
    const { tx, services, eventId, stationId, effectiveAt } = input
    if (await isStationHidden(tx, stationId, effectiveAt, mapRules(services.catalog))) {
      await deleteDomainEvent(tx, eventId)
      return
    }
    await settleEventStation(input)
  },
}
