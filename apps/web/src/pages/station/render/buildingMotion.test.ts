import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { buildBuildingRow } from '../../../test/fixtures/stationRows'
import type { StationSlotEntity } from '../panels/types'
import { stationSlotLayout } from '../slotLayout'
import { createBuildingMotion } from './buildingMotion'

const building = buildBuildingRow()
const entityIn = (slotIndex: number): StationSlotEntity => ({
  kind: 'building_slot',
  slot: stationSlotLayout[slotIndex - 1],
  building: { ...building, slotIndex },
  presentation: { name: 'Storage', iconPath: '', iconScale: 1 },
})
const NOT_HELD = { entity: null, at: null }

beforeEach(() => {
  vi.useFakeTimers()
})
afterEach(() => {
  vi.useRealTimers()
})

function settle(motion: ReturnType<typeof createBuildingMotion>, raised: number | null = null) {
  for (let frame = 0; frame < 100 && (frame === 0 || motion.isMoving()); frame += 1) {
    vi.advanceTimersByTime(16)
    motion.advance(raised, performance.now())
  }
}

describe('createBuildingMotion', () => {
  it('lets a building glide from its old pad to the new one', () => {
    const motion = createBuildingMotion(() => false)
    motion.place([entityIn(1)], NOT_HELD)
    motion.advance(null, performance.now())
    expect(motion.isMoving()).toBe(false)

    motion.place([entityIn(3)], NOT_HELD)
    motion.advance(null, performance.now())
    const [from, , to] = stationSlotLayout
    expect(motion.offsetOf(entityIn(3))).toMatchObject({ x: from.x - to.x, y: from.y - to.y })

    settle(motion)
    expect(motion.isMoving()).toBe(false)
    expect(motion.offsetOf(entityIn(3))).toEqual({ x: 0, y: 0, alpha: 1 })
  })

  it('lets a dragged building go from where it was dropped, and not before', () => {
    const motion = createBuildingMotion(() => false)
    const entity = entityIn(1)
    motion.place([entity], NOT_HELD)
    motion.place([entity], { entity, at: { x: 5, y: 7 } })
    expect(motion.isMoving()).toBe(false)

    motion.place([entity], NOT_HELD)
    motion.advance(null, performance.now())
    expect(motion.offsetOf(entity)).toMatchObject({ x: 5 - entity.slot.x, y: 7 - entity.slot.y })
  })

  it('raises the building under the pointer and lets it down again', () => {
    const motion = createBuildingMotion(() => false)
    settle(motion, 1)
    expect(motion.offsetOf(entityIn(1)).y).toBe(-6)
    settle(motion, null)
    expect(motion.offsetOf(entityIn(1)).y).toBeCloseTo(0)
  })

  it('moves nothing over time with reduced motion', () => {
    const motion = createBuildingMotion(() => true)
    motion.place([entityIn(1)], NOT_HELD)
    motion.place([entityIn(3)], NOT_HELD)
    motion.start(building.id, 'drop')
    motion.advance(3, performance.now())
    expect(motion.isMoving()).toBe(false)
    expect(motion.offsetOf(entityIn(3))).toEqual({ x: 0, y: -6, alpha: 1 })
  })
})
