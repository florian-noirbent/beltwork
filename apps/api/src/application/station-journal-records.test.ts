import type { StationJournalEntry } from '@beltwork/domain'
import { describe, expect, it } from 'vitest'
import { testGameCatalog } from '../test/testGameConfig.js'
import { toStationJournalRecord } from './station-journal-records.js'

const AT = Date.parse('2026-12-15T10:15:00.000Z')
const TRIP = { tripId: 'trip-1', hubId: 'ares_depot', occurredAt: AT } as const

function record(entry: StationJournalEntry) {
  return toStationJournalRecord(entry, testGameCatalog)
}

describe('toStationJournalRecord for buildings', () => {
  it('records a completed construction with its own event type', () => {
    expect(
      toStationJournalRecord(
        {
          kind: 'building_construction_completed',
          occurredAt: AT,
          buildingId: 'b-1',
          buildingType: 'life_support',
        },
        testGameCatalog,
      ),
    ).toEqual({
      eventType: 'station.building.construction.completed.v1',
      importance: 'important',
      description: 'Life Support construction completed!',
      occurredAt: AT,
      metadata: { building_type: 'life_support', level: 1 },
    })
  })

  it('records a completed upgrade with the level reached', () => {
    expect(
      toStationJournalRecord(
        {
          kind: 'building_upgrade_completed',
          occurredAt: AT,
          buildingId: 'b-1',
          buildingType: 'storage',
          level: 2,
        },
        testGameCatalog,
      ),
    ).toEqual({
      eventType: 'station.building.upgrade.finalize.v1',
      importance: 'important',
      description: 'Storage upgraded to level 2!',
      occurredAt: AT,
      metadata: { building_type: 'storage', level: 2 },
    })
  })
})

describe('toStationJournalRecord for trade trips', () => {
  it('writes an arrival with the credits that reached the wallet', () => {
    expect(record({ kind: 'trade_trip_arrived', ...TRIP, releasedCredits: 22_909 })).toEqual({
      eventType: 'station.trade.trip.arrived.v1',
      importance: 'info',
      description: 'Freighter reached Ares Freight Depot: 22909 credits moved to the wallet.',
      occurredAt: AT,
      metadata: { trip_id: 'trip-1', hub_id: 'ares_depot', released_credits: 22_909 },
    })
  })

  it('writes an arrival that released nothing without an amount', () => {
    expect(record({ kind: 'trade_trip_arrived', ...TRIP, releasedCredits: 0 })).toEqual({
      eventType: 'station.trade.trip.arrived.v1',
      importance: 'info',
      description: 'Freighter reached Ares Freight Depot.',
      occurredAt: AT,
      metadata: { trip_id: 'trip-1', hub_id: 'ares_depot', released_credits: 0 },
    })
  })

  it('writes a return with its goods, sorted by name in the text and as given in the metadata', () => {
    const cargo = new Map([
      ['water', 200],
      ['metals', 30],
    ])
    expect(record({ kind: 'trade_trip_returned', ...TRIP, cargo })).toEqual({
      eventType: 'station.trade.trip.returned.v1',
      importance: 'important',
      description: 'Freighter returned from Ares Freight Depot with Metals x30, Water x200.',
      occurredAt: AT,
      metadata: {
        trip_id: 'trip-1',
        hub_id: 'ares_depot',
        resources: [
          { resource_key: 'water', amount: 200 },
          { resource_key: 'metals', amount: 30 },
        ],
      },
    })
  })

  it('writes the return of a trip that only sold without goods', () => {
    expect(record({ kind: 'trade_trip_returned', ...TRIP, cargo: new Map() })).toEqual({
      eventType: 'station.trade.trip.returned.v1',
      importance: 'important',
      description: 'Freighter returned from Ares Freight Depot.',
      occurredAt: AT,
      metadata: { trip_id: 'trip-1', hub_id: 'ares_depot', resources: [] },
    })
  })

  it('names a hub that left the config by its id', () => {
    expect(
      record({ kind: 'trade_trip_arrived', ...TRIP, hubId: 'closed_hub', releasedCredits: 0 })
        .description,
    ).toBe('Freighter reached closed_hub.')
  })

  it('writes the meeting of a delivery trip with the cycler with its reward', () => {
    expect(
      record({
        kind: 'delivery_trip_arrived',
        occurredAt: AT,
        tripId: 'trip-2',
        contractWeekId: 'week-1',
        rewardCredits: 42_000,
      }),
    ).toEqual({
      eventType: 'station.contract.reward.received.v1',
      importance: 'info',
      description:
        'Freighter met the Aldrin Cycler: 42000 credits of contract rewards moved to the wallet.',
      occurredAt: AT,
      metadata: { trip_id: 'trip-2', contract_week_id: 'week-1', reward_credits: 42_000 },
    })
  })

  it('writes the empty return of a delivery trip', () => {
    expect(
      record({
        kind: 'delivery_trip_returned',
        occurredAt: AT,
        tripId: 'trip-2',
        contractWeekId: 'week-1',
      }),
    ).toEqual({
      eventType: 'station.contract.delivery.returned.v1',
      importance: 'important',
      description: 'Freighter returned from the Aldrin Cycler.',
      occurredAt: AT,
      metadata: { trip_id: 'trip-2', contract_week_id: 'week-1' },
    })
  })
})
