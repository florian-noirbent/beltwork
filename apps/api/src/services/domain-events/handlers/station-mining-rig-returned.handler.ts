import { returnHome } from '@beltwork/domain'
import { loadMiningAsteroid } from '../../../infra/mining-operations.js'
import type { AppServices } from '../../../types/api.js'
import { asteroidCompositionForTemplate } from '../../mining-config.service.js'
import { applyMiningTransition } from '../../mining.service.js'
import {
  parseMiningOperationPhasePayload,
  type MiningOperationPhasePayload,
} from '../payload-parsers.js'
import { deleteDomainEvent, loadMiningPhaseEventSubject } from '../game-domain-event-utils.js'
import type { DomainEventHandlerDefinition } from '../types.js'

/**
 * Handler of `station.mining.rig.returned.v1`, the end of a rig's flight home. It loads the
 * operation, its station and the composition of its asteroid's template, applies `returnHome` at
 * the event's `effectiveAt`, and saves the transition: the operation completes, the cargo is added
 * to the station's inventory and the journal says what came home, with the return reason of the
 * payload. A cargo whose asteroid is gone is lost; one whose template has no composition in the
 * config is lost with a warning.
 */
export const stationMiningRigReturnedEventHandler: DomainEventHandlerDefinition<
  MiningOperationPhasePayload,
  AppServices
> = {
  parsePayload: parseMiningOperationPhasePayload,
  async handle(input) {
    const logPrefix = 'domain_event_mining_returned'
    const subject = await loadMiningPhaseEventSubject(input, 'returning', logPrefix)
    if (!subject) {
      return
    }
    const { operation, station } = subject

    const asteroid = await loadMiningAsteroid(input.tx, operation.asteroidId, { lock: false })
    const composition = asteroid
      ? asteroidCompositionForTemplate(input.services.catalog, asteroid.templateId)
      : undefined
    if (asteroid && !composition && operation.quantity > 0) {
      input.services.logger.warn(
        { eventId: input.eventId, asteroidTemplateId: asteroid.templateId },
        `${logPrefix}_missing_composition`,
      )
    }

    const transition = returnHome(
      operation,
      input.effectiveAt.getTime(),
      composition ?? null,
      input.payload.returnReason ?? null,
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
