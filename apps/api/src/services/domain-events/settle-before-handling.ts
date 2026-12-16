import { settleStation } from '../../application/settle-station.js'
import type { AppServices } from '../../types/api.js'
import { settleStationDeps } from '../station-settlement.js'
import type { StationDomainEventContext } from './types.js'

/**
 * Settles the station of a station-scoped event at the event's `effectiveAt` (its `due_at`), in
 * the handler's transaction, which already holds the station lock: steps 1 to 5 of ADR-0003 with
 * no command. The station's wake row is moved to its wake instant (`nextWakeAt`) in the same
 * step.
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
