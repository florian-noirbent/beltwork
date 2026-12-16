import { tradeTripTransitCredits, type HubTradeTrip } from '@beltwork/domain'
import type { GameCatalog } from '@beltwork/game-config'
import { formatJournalResourceList, resolveHubDisplayName } from '../catalog-names.js'
import type { StationJournalRecord } from '../ports/station-journal.js'

/**
 * The journal row of a trip commit, `station.trade.trip.committed.v1` (`info`), dated at the
 * commit: the hub, the goods sold and bought, and the instants of the arrival and the return. The
 * arrival and the return of the trip write their own rows (`toStationJournalRecord`).
 *
 * @example
 * // ADR-0009, section 10.
 * tradeTripCommittedJournalRecord(trip, catalog).description
 * // 'Freighter left for Moon Relay: selling Metal Plates x100, buying Water x200.'
 *
 * @param trip The trip, as committed.
 * @param catalog Game catalog, for display names.
 * @returns The journal row.
 */
export function tradeTripCommittedJournalRecord(
  trip: HubTradeTrip,
  catalog: GameCatalog,
): StationJournalRecord {
  const hub = resolveHubDisplayName(catalog, trip.hubId)
  const sold = formatJournalResourceList(catalog, sideQuantities(trip, 'sale'))
  const bought = formatJournalResourceList(catalog, sideQuantities(trip, 'purchase'))
  const cargo = [sold === '' ? '' : `selling ${sold}`, bought === '' ? '' : `buying ${bought}`]
    .filter((part) => part !== '')
    .join(', ')
  return {
    eventType: 'station.trade.trip.committed.v1',
    importance: 'info',
    description: `Freighter left for ${hub}: ${cargo}.`,
    occurredAt: trip.launchedAt,
    metadata: {
      trip_id: trip.id,
      hub_id: trip.hubId,
      arrive_at: new Date(trip.arriveAt).toISOString(),
      return_at: new Date(trip.returnAt).toISOString(),
      transit_credits: tradeTripTransitCredits(trip.lines),
      lines: trip.lines.map((line) => ({
        resource_key: line.resourceId,
        side: line.side,
        amount: line.quantity,
        total_credits: line.totalCredits,
        commission_credits: line.commissionCredits,
      })),
    },
  }
}

function sideQuantities(trip: HubTradeTrip, side: 'sale' | 'purchase'): [string, number][] {
  return trip.lines
    .filter((line) => line.side === side)
    .map((line) => [line.resourceId, line.quantity])
}
