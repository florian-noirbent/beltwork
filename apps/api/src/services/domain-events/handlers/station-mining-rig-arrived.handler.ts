import { arriveAtAsteroid } from '@beltwork/domain'
import type { AppServices } from '../../../types/api.js'
import { applyMiningTransition } from '../../mining.service.js'
import {
  parseMiningOperationPhasePayload,
  type MiningOperationPhasePayload,
} from '../payload-parsers.js'
import { deleteDomainEvent, loadMiningPhaseEventSubject } from '../game-domain-event-utils.js'
import type { DomainEventHandlerDefinition } from '../types.js'

/**
 * Handler of `station.mining.rig.arrived.v1`, the end of a rig's outbound flight. It loads the
 * operation and its station, applies `arriveAtAsteroid` at the event's `effectiveAt`, and saves
 * the transition: the rig starts mining the haul its launch reserved and the completion event is
 * queued. It neither reads nor locks the asteroid (ADR-0010), so other rigs at the same asteroid
 * do not change its outcome and it does not wait for them.
 */
export const stationMiningRigArrivedEventHandler: DomainEventHandlerDefinition<
  MiningOperationPhasePayload,
  AppServices
> = {
  parsePayload: parseMiningOperationPhasePayload,
  async handle(input) {
    const subject = await loadMiningPhaseEventSubject(
      input,
      'flying_to_destination',
      'domain_event_mining_arrival',
    )
    if (!subject) {
      return
    }
    const { operation, station } = subject

    const transition = arriveAtAsteroid(
      operation,
      input.effectiveAt.getTime(),
      input.services.miningDockRig,
    )
    await applyMiningTransition(
      input.services,
      input.tx,
      station,
      operation,
      transition,
      input.effectiveAt,
    )
    await deleteDomainEvent(input.tx, input.eventId)
  },
}
