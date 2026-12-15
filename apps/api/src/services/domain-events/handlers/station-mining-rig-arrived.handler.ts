import { arriveAtAsteroid } from '@beltwork/domain'
import { isAsteroidBeingMined, loadMiningAsteroid } from '../../../infra/mining-operations.js'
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
 * operation, its station and its asteroid under the asteroid's row lock, applies
 * `arriveAtAsteroid` at the event's `effectiveAt`, and saves the transition: the rig starts mining
 * and the completion event is queued, or it turns home at an occupied or depleted asteroid and the
 * return event is queued. The asteroid's lock makes a second rig that reaches the same asteroid
 * wait until this one has committed, so it sees this rig mining and turns around instead of
 * failing on the active-mining index.
 */
export const stationMiningRigArrivedEventHandler: DomainEventHandlerDefinition<
  MiningOperationPhasePayload,
  AppServices
> = {
  parsePayload: parseMiningOperationPhasePayload,
  async handle(input) {
    const logPrefix = 'domain_event_mining_arrival'
    const subject = await loadMiningPhaseEventSubject(input, 'flying_to_destination', logPrefix)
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

    const transition = arriveAtAsteroid(
      operation,
      input.effectiveAt.getTime(),
      {
        rig: input.services.miningDockRig,
        stationPosition: station.position,
        asteroidPosition: asteroid.position,
      },
      {
        remainingUnits: asteroid.remainingUnits,
        isDepleted: asteroid.isDepleted,
        occupied: await isAsteroidBeingMined(input.tx, asteroid.id, operation.id),
      },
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
