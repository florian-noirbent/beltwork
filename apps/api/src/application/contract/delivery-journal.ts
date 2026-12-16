import { tradeTripTransitCredits, type DeliveryTrip } from '@beltwork/domain'
import type { GameCatalog } from '@beltwork/game-config'
import { formatJournalResourceList } from '../catalog-names.js'
import type { StationJournalRecord } from '../ports/station-journal.js'

/**
 * The journal row of a delivery commit, `station.contract.delivery.committed.v1` (`info`), dated at
 * the commit: the goods delivered, the reward, the meeting with the cycler and the instant the
 * freighter is home (ADR-0011, section 7). The meeting and the return write their own rows
 * (`toStationJournalRecord`). The delivery commit of roadmap item `P6-18` writes it.
 *
 * @example
 * // ADR-0011, section 14.
 * deliveryTripCommittedJournalRecord(trip, catalog).description
 * // 'Freighter left for the Aldrin Cycler: delivering Rig Kits x5, Station Parts x10 for 42000 credits.'
 *
 * @param trip The delivery trip, as committed.
 * @param catalog Game catalog, for display names.
 * @returns The journal row.
 */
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
