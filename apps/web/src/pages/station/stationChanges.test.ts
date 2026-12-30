import { describe, expect, it } from 'vitest'
import { buildFactoryJob } from '../../test/fixtures/apiResponses'
import { buildBuildingRow } from '../../test/fixtures/stationRows'
import { stationChanges, type StationView } from './stationChanges'

const view = (
  buildings: StationView['buildings'],
  miningOperations: StationView['miningOperations'] = [],
): StationView => ({ buildings, miningOperations })

const idle = buildBuildingRow({ level: 2, status: 'idle', factory_job: null })
const NOTHING = { ordered: [], finished: [], produced: [], hasRigReturned: false }

describe('stationChanges', () => {
  it('sees nothing in the same station', () => {
    expect(stationChanges(view([idle]), view([idle]))).toEqual(NOTHING)
  })

  it('sees an order, once, and its end', () => {
    const upgrading = { ...idle, status: 'upgrading' as const }
    const done = { ...idle, level: 3 }
    expect(stationChanges(view([idle]), view([upgrading])).ordered).toEqual([upgrading])
    expect(stationChanges(view([upgrading]), view([upgrading]))).toEqual(NOTHING)
    expect(stationChanges(view([upgrading]), view([done]))).toEqual({
      ...NOTHING,
      finished: [done],
    })
  })

  it('leaves out what finished while the computer was asleep', () => {
    const upgradeFinishAt = '2026-01-01T10:00:00.000Z'
    const before = view([{ ...idle, status: 'upgrading', upgradeFinishAt }])
    const after = view([{ ...idle, level: 3 }])
    const at = (time: string) => stationChanges(before, after, Date.parse(time)).finished
    expect(at('2026-01-01T10:00:05.000Z')).toHaveLength(1)
    expect(at('2026-01-01T12:00:00.000Z')).toEqual([])
  })

  it('takes a cancelled construction for no change to show', () => {
    const building = { ...idle, level: 0, status: 'constructing' as const }
    expect(stationChanges(view([]), view([building])).ordered).toEqual([building])
    expect(stationChanges(view([building]), view([]))).toEqual(NOTHING)
  })

  it('sees the cycles of a job, and not a new job', () => {
    const at = (cycles_completed: number, blueprint_id = 'refine_metal_plates') =>
      buildBuildingRow({ factory_job: buildFactoryJob({ cycles_completed, blueprint_id }) })
    expect(stationChanges(view([at(1)]), view([at(2)])).produced).toHaveLength(1)
    expect(stationChanges(view([at(1)]), view([at(5, 'another')])).produced).toEqual([])
    expect(stationChanges(view([idle]), view([at(1)])).produced).toEqual([])
  })

  it('sees a rig come home', () => {
    const home = view([], [])
    expect(stationChanges(view([], [{ id: 'a', status: 'returning' }]), home).hasRigReturned).toBe(
      true,
    )
    expect(stationChanges(view([], [{ id: 'a', status: 'mining' }]), home).hasRigReturned).toBe(
      false,
    )
  })
})
