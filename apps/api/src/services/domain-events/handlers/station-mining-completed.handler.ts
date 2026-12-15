import { completeMining } from '@beltwork/domain'
import { loadMiningAsteroid } from '../../../infra/mining-operations.js'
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
 * operation, its station and its asteroid under the asteroid's row lock, applies `completeMining`
 * at the event's `effectiveAt`, and saves the transition: the units taken from the asteroid and
 * the player's scan of it, the operation flying home and its return event, with the return
 * reason in the payload.
 */
export const stationMiningCompletedEventHandler: DomainEventHandlerDefinition<
  MiningOperationPhasePayload,
  AppServices
> = {
  parsePayload: parseMiningOperationPhasePayload,
  async handle(input) {
    const logPrefix = 'domain_event_mining_completed'
    const subject = await loadMiningPhaseEventSubject(input, 'mining', logPrefix)
    if (!subject) {
      return
    }
    const { operation, station } = subject

    // Lock order: station (taken by the processor), operation, then asteroid.
    const asteroid = await loadMiningAsteroid(input.tx, operation.asteroidId, { lock: true })
    if (!asteroid) {
      input.services.logger.warn({ eventId: input.eventId }, `${logPrefix}_missing_asteroid`)
      await deleteDomainEvent(input.tx, input.eventId)
      return
    }

    const transition = completeMining(
      operation,
      input.effectiveAt.getTime(),
      {
        rig: input.services.miningDockRig,
        stationPosition: station.position,
        asteroidPosition: asteroid.position,
      },
      asteroid.remainingUnits,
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
