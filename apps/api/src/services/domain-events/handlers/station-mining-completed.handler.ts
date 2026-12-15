import { completeMining } from '@beltwork/domain'
import type { AppServices } from '../../../types/api.js'
import { applyMiningTransition } from '../../mining.service.js'
import {
  parseMiningOperationPhasePayload,
  type MiningOperationPhasePayload,
} from '../payload-parsers.js'
import { deleteDomainEvent, loadMiningPhaseEventSubject } from '../game-domain-event-utils.js'
import type { DomainEventHandlerDefinition } from '../types.js'

/**
 * Handler of `station.mining.completed.v1`, the end of a rig's mining phase. It loads the
 * operation and its station, applies `completeMining` at the event's `effectiveAt`, and saves the
 * transition: the operation holds its whole reserved haul and flies home, and its return event is
 * queued with the return reason in the payload. It neither reads nor writes the asteroid, whose
 * units left with the launch (ADR-0010).
 */
export const stationMiningCompletedEventHandler: DomainEventHandlerDefinition<
  MiningOperationPhasePayload,
  AppServices
> = {
  parsePayload: parseMiningOperationPhasePayload,
  async handle(input) {
    const subject = await loadMiningPhaseEventSubject(
      input,
      'mining',
      'domain_event_mining_completed',
    )
    if (!subject) {
      return
    }
    const { operation, station } = subject

    const transition = completeMining(operation, input.effectiveAt.getTime())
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
