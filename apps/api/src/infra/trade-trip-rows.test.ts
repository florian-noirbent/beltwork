import type { DeliveryTrip, HubTradeTrip } from '@beltwork/domain'
import { describe, expect, it } from 'vitest'
import {
  deliveryTripCommitMovements,
  tradeTripCommitEqual,
  tradeTripFromRows,
  tradeTripLineRowValues,
  tradeTripRowValues,
  type StoredTradeTrip,
  type StoredTradeTripLine,
} from './trade-trip-rows.js'

/**
 * The mapping between the trip rows and the trips of the station aggregate, for both destinations
 * (roadmap items P6-13 and P6-17), and the movements of a delivery commit.
 */

const AT = Date.parse('2027-01-06T12:00:00.000Z')

const HUB_TRIP: HubTradeTrip = {
  id: 'trip-hub',
  destination: 'hub',
  hubId: 'ares_depot',
  phase: 'outbound',
  launchedAt: AT,
  arriveAt: AT + 900_000,
  returnAt: AT + 1_800_000,
  lines: [
    { resourceId: 'metals', side: 'sale', quantity: 10, totalCredits: 900, commissionCredits: 45 },
  ],
}

const DELIVERY_TRIP: DeliveryTrip = {
  id: 'trip-cycler',
  destination: 'cycler',
  contractWeekId: 'week-1',
  meetingPoint: { x: 3574.8, y: 4072.44 },
  phase: 'returning',
  launchedAt: AT,
  arriveAt: AT + 204_075,
  returnAt: AT + 408_149,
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

/** The stored row and lines of a trip, as `tradeTripRowValues` and the line values write them. */
function rowsOf(trip: HubTradeTrip | DeliveryTrip): [StoredTradeTrip, StoredTradeTripLine[]] {
  const row = tradeTripRowValues(trip)
  const lines = tradeTripLineRowValues(trip).map((line): StoredTradeTripLine => ({
    resourceId: line.resourceId,
    side: line.side,
    contractId: line.contractId,
    quantity: line.quantity,
    totalCredits: line.totalCredits,
    commissionCredits: line.commissionCredits,
  }))
  return [row, lines]
}

describe('trip rows', () => {
  it('round-trips a trip to a hub and a delivery trip through their rows', () => {
    for (const trip of [HUB_TRIP, DELIVERY_TRIP]) {
      const [row, lines] = rowsOf(trip)

      expect(tradeTripFromRows(row, lines)).toEqual(trip)
    }
  })

  it('writes a destination, and a meeting point only for the cycler', () => {
    expect(rowsOf(HUB_TRIP)[0]).toMatchObject({
      hubId: 'ares_depot',
      contractWeekId: null,
      meetX: null,
      meetY: null,
    })
    expect(rowsOf(DELIVERY_TRIP)[0]).toMatchObject({
      hubId: null,
      contractWeekId: 'week-1',
      meetX: 3574.8,
      meetY: 4072.44,
    })
    expect(rowsOf(HUB_TRIP)[1].map((line) => line.contractId)).toEqual([null])
    expect(rowsOf(DELIVERY_TRIP)[1].map((line) => line.contractId)).toEqual([
      'contract-mars',
      'contract-moon',
    ])
  })

  it('refuses rows that name no destination or mix the lines of the two', () => {
    const [hubRow, hubLines] = rowsOf(HUB_TRIP)
    const [deliveryRow, deliveryLines] = rowsOf(DELIVERY_TRIP)

    expect(() =>
      tradeTripFromRows({ ...deliveryRow, contractWeekId: null }, deliveryLines),
    ).toThrow(/neither a hub nor a contract week/)
    expect(() => tradeTripFromRows({ ...deliveryRow, meetY: null }, deliveryLines)).toThrow(
      /neither a hub nor a contract week/,
    )
    expect(() => tradeTripFromRows(hubRow, deliveryLines)).toThrow(/delivery line/)
    expect(() => tradeTripFromRows(deliveryRow, hubLines)).toThrow(/not a delivery to a contract/)
  })

  it('compares what the commit fixed, whatever the phase and the order of the lines', () => {
    const reordered = { ...DELIVERY_TRIP, lines: [...DELIVERY_TRIP.lines].reverse() }

    expect(tradeTripCommitEqual(DELIVERY_TRIP, { ...reordered, phase: 'completed' })).toBe(true)
    expect(
      tradeTripCommitEqual(DELIVERY_TRIP, { ...DELIVERY_TRIP, meetingPoint: { x: 0, y: 0 } }),
    ).toBe(false)
    expect(
      tradeTripCommitEqual(DELIVERY_TRIP, { ...DELIVERY_TRIP, contractWeekId: 'week-2' }),
    ).toBe(false)
    expect(
      tradeTripCommitEqual(DELIVERY_TRIP, {
        ...DELIVERY_TRIP,
        lines: DELIVERY_TRIP.lines.map((line) => ({ ...line, contractId: 'contract-other' })),
      }),
    ).toBe(false)
    expect(tradeTripCommitEqual(DELIVERY_TRIP, HUB_TRIP)).toBe(false)
  })
})

describe('deliveryTripCommitMovements', () => {
  const accounts = new Map([
    ['contract-mars', 'account-mars'],
    ['contract-moon', 'account-moon'],
  ])

  it('moves each reward from the contract account of its issuer to transit, as in ADR-0011, section 14', () => {
    expect(deliveryTripCommitMovements(DELIVERY_TRIP, accounts, 'transit-1')).toEqual([
      {
        kind: 'contract_reward',
        fromAccountId: 'account-mars',
        toAccountId: 'transit-1',
        amount: 30_000,
      },
      {
        kind: 'contract_reward',
        fromAccountId: 'account-moon',
        toAccountId: 'transit-1',
        amount: 12_000,
      },
    ])
  })

  it('refuses a contract without a paying account', () => {
    expect(() =>
      deliveryTripCommitMovements(
        DELIVERY_TRIP,
        new Map([['contract-mars', 'account-mars']]),
        'transit-1',
      ),
    ).toThrow(/contract-moon has no paying account/)
  })
})
