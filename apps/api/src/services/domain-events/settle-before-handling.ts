import { settleStation } from '../../application/settle-station.js'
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
