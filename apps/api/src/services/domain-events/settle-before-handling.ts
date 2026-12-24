import { settleStation } from '../../application/settle-station.js'
import type { AppServices } from '../../types/api.js'
import { settleStationDeps } from '../station-settlement.js'
import type { StationDomainEventContext } from './types.js'

/**
 * Settles the station at the event's `effectiveAt` in the handler's transaction, which already
 * holds the station lock.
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
