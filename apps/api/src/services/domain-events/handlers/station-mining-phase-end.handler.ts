import type { AppServices } from '../../../types/api.js'
import { deleteDomainEvent } from '../game-domain-event-utils.js'
import {
  parseMiningOperationPhasePayload,
  type MiningOperationPhasePayload,
} from '../payload-parsers.js'
import { settleEventStation } from '../settle-before-handling.js'
import type { DomainEventHandlerDefinition } from '../types.js'

/**
 * Handler of the three event types that ended the phases of a mining operation before mining
 * joined the station simulation (roadmap item `P5-09`): `station.mining.rig.arrived.v1`,
 * `station.mining.completed.v1` and `station.mining.rig.returned.v1`. Nothing schedules them any
 * more; it handles the rows of these types that are still queued. It settles the station at the
 * row's `due_at`, which ends the phase in the simulation if the station has not done so already,
 * writes the journal entries dated at the phase ends and moves the wake row, then deletes its own
 * row. A row whose phase an earlier settle or a recall has ended changes nothing.
 *
 * The return reason that a return event carried in its payload was copied onto its operation by
 * the migration of `P5-09`, so the payload is only checked, not read.
 */
export const stationMiningPhaseEndEventHandler: DomainEventHandlerDefinition<
  MiningOperationPhasePayload,
  AppServices
> = {
  parsePayload: parseMiningOperationPhasePayload,
  async handle(input) {
    await settleEventStation(input)
    await deleteDomainEvent(input.tx, input.eventId)
  },
}
