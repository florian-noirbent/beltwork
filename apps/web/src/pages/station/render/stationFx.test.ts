import { describe, expect, it } from 'vitest'
import type { FactoryJobRow } from '../../../types/app'
import { buildingLamp } from './stationFx'

function job(status: FactoryJobRow['status']): FactoryJobRow {
  return {
    blueprintId: 'bp_refine_metal_plates',
    status,
    blockedReason: null,
    targetCycles: null,
    cyclesCompleted: 0,
    cycleStartedAt: null,
    cycleFinishAt: null,
    slowdownReason: null,
  }
}

describe('buildingLamp', () => {
  const powerOverTime = (building: Parameters<typeof buildingLamp>[0]) =>
    [0, 350, 700, 1050].map((timeMs) => buildingLamp(building, timeMs, 1).power)

  it('blinks amber while a building is constructed or upgraded', () => {
    for (const status of ['constructing', 'upgrading'] as const) {
      const building = { status, factoryJob: null }

      expect(buildingLamp(building, 0, 1).color).toBe('#ffbf57')
      expect(new Set(powerOverTime(building)).size).toBe(2)
    }
  })

  it('tells a producing, a blocked and an idle factory apart', () => {
    const running = buildingLamp({ status: 'idle', factoryJob: job('running') }, 0, 1)
    const blocked = buildingLamp({ status: 'idle', factoryJob: job('blocked') }, 0, 1)
    const idle = buildingLamp({ status: 'idle', factoryJob: null }, 0, 1)

    expect(blocked.color).not.toBe(running.color)
    expect(running.power).toBeGreaterThan(idle.power)
  })

  it('is steady for a building that does nothing', () => {
    expect(new Set(powerOverTime({ status: 'idle', factoryJob: null })).size).toBe(1)
  })
})
