import { tradeTripTransitCredits, type DeliveryTrip } from '@beltwork/domain'
import type { GameCatalog } from '@beltwork/game-config'
import { formatJournalResourceList } from '../catalog-names.js'
import type { StationJournalRecord } from '../ports/station-journal.js'

/** Dated at the commit. The meeting and the return write their own rows. */
export function deliveryTripCommittedJournalRecord(
  trip: DeliveryTrip,
  catalog: GameCatalog,
): StationJournalRecord {
  const goods = formatJournalResourceList(
    catalog,
    trip.lines.map((line) => [line.resourceId, line.quantity]),
  )
  const rewardCredits = tradeTripTransitCredits(trip.lines)
  return {
    eventType: 'station.contract.delivery.committed.v1',
    importance: 'info',
    description: `Freighter left for the Aldrin Cycler: delivering ${goods} for ${rewardCredits} credits.`,
    occurredAt: trip.launchedAt,
    metadata: {
      trip_id: trip.id,
      contract_week_id: trip.contractWeekId,
      arrive_at: new Date(trip.arriveAt).toISOString(),
      return_at: new Date(trip.returnAt).toISOString(),
      meeting_point: { x: trip.meetingPoint.x, y: trip.meetingPoint.y },
      reward_credits: rewardCredits,
      lines: trip.lines.map((line) => ({
        contract_id: line.contractId,
        resource_key: line.resourceId,
        amount: line.quantity,
        reward_credits: line.totalCredits,
      })),
    },
  }
}
