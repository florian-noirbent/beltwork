import { describe, expect, it } from 'vitest'
import { testGameCatalog } from '../test/testGameConfig.js'
import { toFactoryJournalRecord } from './factory-journal-records.js'
import { toStationJournalRecord } from './station-journal-records.js'

const AT = Date.parse('2026-12-15T18:01:00.000Z')
const JOB = {
  occurredAt: AT,
  buildingId: 'b-1',
  buildingType: 'refinery',
  blueprintId: 'refine_metal_plates',
} as const
const JOB_METADATA = {
  building_id: 'b-1',
  building_type: 'refinery',
  blueprint_id: 'refine_metal_plates',
}

describe('toFactoryJournalRecord', () => {
  it.each([
    [3, 'Refinery finished its batch of Metal Plating: 3 cycles.'],
    [1, 'Refinery finished its batch of Metal Plating: 1 cycle.'],
  ])('writes a batch of %i cycles that finished', (cyclesCompleted, description) => {
    expect(
      toFactoryJournalRecord(
        { kind: 'factory_batch_finished', ...JOB, cyclesCompleted },
        testGameCatalog,
      ),
    ).toEqual({
      eventType: 'station.factory.batch.finished.v1',
      importance: 'important',
      description,
      occurredAt: AT,
      metadata: { ...JOB_METADATA, cycles_completed: cyclesCompleted },
    })
  })

  it('writes the first cycle of a job', () => {
    expect(
      toFactoryJournalRecord({ kind: 'factory_first_cycle_finished', ...JOB }, testGameCatalog),
    ).toEqual({
      eventType: 'station.factory.first_cycle.finished.v1',
      importance: 'info',
      description: 'Refinery finished its first cycle of Metal Plating.',
      occurredAt: AT,
      metadata: JOB_METADATA,
    })
  })

  it.each([
    ['missing_inputs', 'Refinery stopped Metal Plating: missing inputs.'],
    ['storage_full', 'Refinery stopped Metal Plating: storage is full.'],
  ] as const)('writes a job blocked on %s as a warning', (reason, description) => {
    expect(
      toFactoryJournalRecord({ kind: 'factory_blocked', ...JOB, reason }, testGameCatalog),
    ).toEqual({
      eventType: 'station.factory.blocked.v1',
      importance: 'warning',
      description,
      occurredAt: AT,
      metadata: { ...JOB_METADATA, reason },
    })
  })

  it('names a building type and a blueprint that left the config by their ids', () => {
    expect(
      toFactoryJournalRecord(
        {
          kind: 'factory_blocked',
          ...JOB,
          buildingType: 'old_mill',
          blueprintId: 'old_recipe',
          reason: 'missing_inputs',
        },
        testGameCatalog,
      ).description,
    ).toBe('old_mill stopped old_recipe: missing inputs.')
  })

  it('is the mapping of the station journal for the factory kinds', () => {
    const entry = { kind: 'factory_blocked', ...JOB, reason: 'missing_inputs' } as const
    expect(toStationJournalRecord(entry, testGameCatalog)).toEqual(
      toFactoryJournalRecord(entry, testGameCatalog),
    )
  })
})
