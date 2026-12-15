import { describe, expect, it } from 'vitest'
import { testGameCatalog } from '../test/testGameConfig.js'
import { toStationJournalRecord } from './station-journal-records.js'

const AT = Date.parse('2026-03-11T18:01:00.000Z')

describe('toStationJournalRecord', () => {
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
