import type { DeliveryTrip } from '@beltwork/domain'
import { describe, expect, it } from 'vitest'
import { testGameCatalog } from '../../test/testGameConfig.js'
import { deliveryTripCommittedJournalRecord } from './delivery-journal.js'

/** The delivery trip of ADR-0011, section 14. */
const LAUNCHED_AT = Date.parse('2027-01-06T12:00:00.000Z')
const TRIP: DeliveryTrip = {
  id: 'trip-1',
  destination: 'cycler',
  contractWeekId: 'week-1',
  meetingPoint: { x: 3574.8, y: 4072.44 },
  launchedAt: LAUNCHED_AT,
  arriveAt: LAUNCHED_AT + 204_075,
  returnAt: LAUNCHED_AT + 408_150,
  phase: 'outbound',
  lines: [
    {
      side: 'deliver',
      contractId: 'contract-mars',
      resourceId: 'station_parts',
      quantity: 10,
      totalCredits: 30_000,
      commissionCredits: 0,
    },
    {
      side: 'deliver',
      contractId: 'contract-moon',
      resourceId: 'rig_kits',
      quantity: 5,
      totalCredits: 12_000,
      commissionCredits: 0,
    },
  ],
}

describe('deliveryTripCommittedJournalRecord', () => {
  it('records the commit of ADR-0011, section 14, dated at the launch', () => {
    expect(deliveryTripCommittedJournalRecord(TRIP, testGameCatalog)).toEqual({
      eventType: 'station.contract.delivery.committed.v1',
      importance: 'info',
      description:
        'Freighter left for the Aldrin Cycler: delivering Rig Kits x5, Station Parts x10 for 42000 credits.',
      occurredAt: LAUNCHED_AT,
      metadata: {
        trip_id: 'trip-1',
        contract_week_id: 'week-1',
        arrive_at: '2027-01-06T12:03:24.075Z',
        return_at: '2027-01-06T12:06:48.150Z',
        meeting_point: { x: 3574.8, y: 4072.44 },
        reward_credits: 42_000,
        lines: [
          {
            contract_id: 'contract-mars',
            resource_key: 'station_parts',
            amount: 10,
            reward_credits: 30_000,
          },
          {
            contract_id: 'contract-moon',
            resource_key: 'rig_kits',
            amount: 5,
            reward_credits: 12_000,
          },
        ],
      },
    })
  })
})
