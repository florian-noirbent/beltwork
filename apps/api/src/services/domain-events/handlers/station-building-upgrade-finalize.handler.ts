import type { AppServices } from '../../../types/api.js'
import { deleteDomainEvent } from '../game-domain-event-utils.js'
import { parseUpgradeFinalizePayload, type UpgradeFinalizePayload } from '../payload-parsers.js'
import { settleEventStation } from '../settle-before-handling.js'
import type { DomainEventHandlerDefinition } from '../types.js'

/**
 * Handler of `station.building.upgrade.finalize.v1`, the event that completed an upgrade before
 * the settle sequence existed. Nothing schedules it any more; it handles the rows of that type
 * that are still queued. It settles the station at the row's `due_at`, which completes the upgrade
 * in the simulation if the station has not done so already, writes the journal entry dated at
 * the upgrade's finish and moves the wake row, then deletes its own row. A row whose upgrade was
 * completed by an earlier settle changes nothing.
 */
export const stationBuildingUpgradeFinalizeEventHandler: DomainEventHandlerDefinition<
  UpgradeFinalizePayload,
  AppServices
> = {
  parsePayload: parseUpgradeFinalizePayload,
  async handle(input) {
    await settleEventStation(input)
    await deleteDomainEvent(input.tx, input.eventId)
  },
}
