import type { StationBuildingState } from '@beltwork/domain'
import { describe, expect, it } from 'vitest'
import { buildingChanged, buildingColumns, buildingFromRow } from './station-building-rows.js'

const STARTED_AT = Date.parse('2026-03-11T18:00:00.000Z')

const idle: StationBuildingState = {
  id: 'b-1',
  buildingType: 'storage',
  slotIndex: 7,
  level: 4,
  upgrade: null,
  job: null,
}
const upgrading: StationBuildingState = {
  ...idle,
  upgrade: { startedAt: STARTED_AT, finishAt: STARTED_AT + 60_000 },
}
const constructing: StationBuildingState = { ...upgrading, level: 0 }

describe('station building rows', () => {
  it.each([
    ['idle', idle],
    ['upgrading', upgrading],
    ['constructing', constructing],
  ])('stores the status of an %s building and reads the building back', (status, building) => {
    const columns = buildingColumns(building)

    expect(columns.status).toBe(status)
    expect(buildingFromRow({ id: building.id, ...columns }, null)).toEqual(building)
  })

  it('refuses a row whose status does not match its timer, or with half a timer', () => {
    const row = { id: 'b-1', ...buildingColumns(upgrading) }

    expect(() => buildingFromRow({ ...row, status: 'idle' }, null)).toThrow(
      'building b-1 is stored as idle but its state is upgrading',
    )
    expect(() => buildingFromRow({ ...row, finishAt: null }, null)).toThrow(/needs both or neither/)
  })

  it('compares the stored values, not the job, which has its own row', () => {
    const job = {
      status: 'completed',
      blueprintId: 'refine_metal_plates',
      targetCycles: 1,
      cyclesCompleted: 1,
      outputRemainders: new Map(),
    } as const

    expect(buildingChanged(idle, { ...idle, job })).toBe(false)
    expect(buildingChanged(idle, { ...idle, level: 5 })).toBe(true)
    expect(buildingChanged(idle, upgrading)).toBe(true)
  })
})
