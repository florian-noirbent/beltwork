import { tradeTripTransitCredits, type HubTradeTrip } from '@beltwork/domain'
import type { GameCatalog } from '@beltwork/game-config'
import { formatJournalResourceList, resolveHubDisplayName } from '../catalog-names.js'
import type { StationJournalRecord } from '../ports/station-journal.js'

/** Dated at the commit. The arrival and the return write their own rows. */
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
