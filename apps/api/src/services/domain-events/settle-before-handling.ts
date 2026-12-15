import { settleStation, startPassOnly } from '../../application/settle-station.js'
import type { AppServices } from '../../types/api.js'
import { settleStationDeps } from '../station-settlement.js'
import type { DomainEventHandlerDefinition, StationDomainEventContext } from './types.js'

/**
 * Settles the station of a station-scoped event at the event's `effectiveAt` (its `due_at`), in
 * the handler's transaction, which already holds the station lock: steps 1 to 5 of ADR-0003 with
 * no command. The station's wake row is moved to its next change in the same step.
 *
 * @param context Context of the station-scoped handler.
 */
export async function settleEventStation(
  context: StationDomainEventContext<AppServices>,
): Promise<void> {
  await settleStation(settleStationDeps(context.services), context.tx, {
    stationId: context.stationId,
    effectiveAt: context.effectiveAt.getTime(),
    trigger: 'event',
  })
}

/**
 * Wraps a station-scoped handler so that it settles the station first (`settleEventStation`) and
 * then does its own work in the same transaction. The mining handlers use it: mining is not part
 * of the station simulation until roadmap item `P5-09`, so they still apply their mining
 * transition and save its rows themselves, but only after the station was brought to the event's
 * `due_at` and saved. A
 * station never moves back in time: when the station was already settled to a later instant, the
 * settle changes nothing and `last_simulated_at` stays where it is.
 *
 * @param definition Handler that writes station rows directly.
 * @returns The same handler, settling first.
 */
export function settleBeforeHandling<TPayload>(
  definition: DomainEventHandlerDefinition<TPayload, AppServices>,
): DomainEventHandlerDefinition<TPayload, AppServices> {
  return {
    parsePayload: definition.parsePayload,
    async handle(input) {
      await settleEventStation(input)
      await definition.handle(input)
    },
  }
}

/**
 * Wraps a station-scoped handler that adds to the station's inventory outside the aggregate, so
 * that after its own work it settles the station again at the event's `effectiveAt`, in the same
 * transaction, with `startPassOnly`: the factory start pass then runs on the new inventory, a job
 * blocked on missing inputs that the units let start starts at once, and the station's wake row
 * follows (ADR-0006, section 6, "Commands"). The station was already settled to that instant, so
 * the second settle simulates nothing. The rig-returned handler uses it until roadmap item `P5-09`
 * makes mining part of the simulation.
 *
 * @param definition Handler that writes station rows directly.
 * @returns The same handler, followed by the start pass.
 */
export function startPassAfterHandling<TPayload>(
  definition: DomainEventHandlerDefinition<TPayload, AppServices>,
): DomainEventHandlerDefinition<TPayload, AppServices> {
  return {
    parsePayload: definition.parsePayload,
    async handle(input) {
      await definition.handle(input)
      await settleStation(settleStationDeps(input.services), input.tx, {
        stationId: input.stationId,
        effectiveAt: input.effectiveAt.getTime(),
        trigger: 'event',
        command: startPassOnly,
      })
    },
  }
}
