import { describe, expect, it } from 'vitest'
import type { FactoryJobRow } from '../../../types/app'
import { buildingLamp, waitingCall } from './stationFx'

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

describe('waitingCall', () => {
  /** Over a second, at 30 frames a second. */
  const largestStep = (ship: 'rig' | 'freighter') => {
    const powers = Array.from(
      { length: 30 },
      (_, frame) => waitingCall({ ship, state: 'docked' }, frame * 33)?.power ?? 0,
    )
    return Math.max(...powers.slice(1).map((power, index) => Math.abs(power - powers[index])))
  }

  it('blinks a docked rig and lets a docked freighter swell and fade', () => {
    expect(largestStep('rig')).toBe(1)
    expect(largestStep('freighter')).toBeLessThan(0.05)
    expect(waitingCall({ ship: 'freighter', state: 'docked' }, 2000)?.power).toBeCloseTo(0)
  })

  it('is lit while the clock stands under reduced motion', () => {
    expect(waitingCall({ ship: 'rig', state: 'docked' }, 0)?.power).toBe(1)
    expect(waitingCall({ ship: 'freighter', state: 'docked' }, 0)?.power).toBe(1)
  })

  it('leaves out a ship that moves and the shuttle', () => {
    expect(waitingCall({ ship: 'freighter', state: 'departing' }, 0)).toBeNull()
    expect(waitingCall({ ship: 'shuttle', state: 'docked' }, 0)).toBeNull()
  })
})
