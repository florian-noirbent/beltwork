import type { StationCondition } from '@beltwork/domain'
import { describe, expect, it } from 'vitest'
import { testGameCatalog } from '../test/testGameConfig.js'
import {
  toConditionClearedJournalRecord,
  toConstraintWarningJournalRecord,
} from './condition-journal-records.js'
import { toStationJournalRecord } from './station-journal-records.js'

const OPENED = Date.parse('2026-12-16T09:00:00.000Z')
const CLEARED = Date.parse('2026-12-16T11:12:00.000Z')
const CLOSED = Date.parse('2026-12-16T11:42:00.000Z')
const SUMMARY_TIMES = {
  opened_at: '2026-12-16T09:00:00.000Z',
  cleared_at: '2026-12-16T11:12:00.000Z',
}

/** The summary entry of a condition that began `occurrences` times. */
function cleared(condition: StationCondition, occurrences: number) {
  return {
    kind: 'station_condition_cleared',
    occurredAt: CLOSED,
    condition,
    openedAt: OPENED,
    clearedAt: CLEARED,
    occurrences,
  } as const
}

describe('toConstraintWarningJournalRecord', () => {
  it.each([
    ['low_power', 250, 'Factories slowed to 25.0% speed: low power.'],
    ['too_hot', 517, 'Factories slowed to 51.7% speed: too hot.'],
    ['no_water', 250, 'Factories slowed to 25.0% speed: life support has no water.'],
  ] as const)('writes a station slowed by %s as a warning', (reason, stationPermille, text) => {
    expect(
      toConstraintWarningJournalRecord(
        { kind: 'station_throttled', occurredAt: OPENED, reason, stationPermille },
        testGameCatalog,
      ),
    ).toEqual({
      eventType: 'station.constraint.slowdown.v1',
      importance: 'warning',
      description: text,
      occurredAt: OPENED,
      metadata: { reason, station_permille: stationPermille },
    })
  })

  it('writes storage over capacity as a warning', () => {
    expect(
      toConstraintWarningJournalRecord(
        { kind: 'storage_over_capacity', occurredAt: OPENED },
        testGameCatalog,
      ),
    ).toEqual({
      eventType: 'station.constraint.over_capacity.v1',
      importance: 'warning',
      description:
        'Storage is over capacity: factories and mining launches wait until there is room.',
      occurredAt: OPENED,
      metadata: {},
    })
  })

  it('writes a resource that ran out as a warning, by its id when it left the config', () => {
    expect(
      toConstraintWarningJournalRecord(
        { kind: 'resource_dry', occurredAt: OPENED, resourceKey: 'water' },
        testGameCatalog,
      ),
    ).toEqual({
      eventType: 'station.constraint.supply.v1',
      importance: 'warning',
      description: 'The station ran out of Water.',
      occurredAt: OPENED,
      metadata: { resource_key: 'water' },
    })
    expect(
      toConstraintWarningJournalRecord(
        { kind: 'resource_dry', occurredAt: OPENED, resourceKey: 'old_fuel' },
        testGameCatalog,
      ).description,
    ).toBe('The station ran out of old_fuel.')
  })
})

describe('toConditionClearedJournalRecord', () => {
  it.each([
    [
      { kind: 'station_throttled' },
      1,
      'station.constraint.slowdown.v1',
      'Factories are no longer slowed down.',
      {},
    ],
    [
      { kind: 'station_throttled' },
      12,
      'station.constraint.slowdown.v1',
      'Factories are no longer slowed down. It slowed down 12 times since the first warning.',
      {},
    ],
    [
      { kind: 'storage_over_capacity' },
      3,
      'station.constraint.over_capacity.v1',
      'Storage is back within capacity. It went over 3 times since the first warning.',
      {},
    ],
    [
      { kind: 'resource_dry', resourceKey: 'water' },
      1,
      'station.constraint.supply.v1',
      'The station has Water again.',
      { resource_key: 'water' },
    ],
  ] as const)(
    'sums up %o that began %i times as info, with the event type of its warning',
    (condition, occurrences, eventType, description, subject) => {
      expect(
        toConditionClearedJournalRecord(cleared(condition, occurrences), testGameCatalog),
      ).toEqual({
        eventType,
        importance: 'info',
        description,
        occurredAt: CLOSED,
        metadata: { condition: condition.kind, ...subject, ...SUMMARY_TIMES, occurrences },
      })
    },
  )

  it('sums up the waits of a factory job', () => {
    const condition = {
      kind: 'factory_blocked',
      buildingId: 'b-1',
      buildingType: 'assembler',
      blueprintId: 'assemble_emergency_coolant_pack',
      reason: 'missing_inputs',
    } as const
    expect(toConditionClearedJournalRecord(cleared(condition, 216), testGameCatalog)).toEqual({
      eventType: 'station.factory.blocked.v1',
      importance: 'info',
      description:
        'Assembler stopped Emergency Coolant Pack 216 times for missing inputs; the last wait ended 30 minutes ago.',
      occurredAt: CLOSED,
      metadata: {
        condition: 'factory_blocked',
        building_id: 'b-1',
        building_type: 'assembler',
        blueprint_id: 'assemble_emergency_coolant_pack',
        reason: 'missing_inputs',
        hold_minutes: 30,
        ...SUMMARY_TIMES,
        occurrences: 216,
      },
    })
  })

  it('is what toStationJournalRecord writes for the entries of the watched conditions', () => {
    const entry = cleared({ kind: 'storage_over_capacity' }, 2)
    expect(toStationJournalRecord(entry, testGameCatalog)).toEqual(
      toConditionClearedJournalRecord(entry, testGameCatalog),
    )
    const warning = { kind: 'storage_over_capacity', occurredAt: OPENED } as const
    expect(toStationJournalRecord(warning, testGameCatalog)).toEqual(
      toConstraintWarningJournalRecord(warning, testGameCatalog),
    )
  })
})
