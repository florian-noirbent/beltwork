import type { SteppedLevelScaling } from '@beltwork/game-config'
import * as fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { miningRigCapacityForLevel } from './rig-capacity.js'

describe('miningRigCapacityForLevel', () => {
  const rigSlotScaling: SteppedLevelScaling = {
    stat: 'max_active_rigs',
    base: 2,
    per_level_add_every_n_levels: 3,
    add_value: 2,
  }

  it('adds add_value rigs once every n levels above level 1', () => {
    expect(
      [1, 2, 3, 4, 5, 6, 7].map((level) => miningRigCapacityForLevel(level, rigSlotScaling)),
    ).toEqual([2, 2, 2, 4, 4, 4, 6])
  })

  it('treats levels below 1 as level 1 and rounds fractional levels down', () => {
    expect(miningRigCapacityForLevel(0, rigSlotScaling)).toBe(2)
    expect(miningRigCapacityForLevel(4.9, rigSlotScaling)).toBe(4)
  })

  it('is a whole number that never decreases when the level grows', async () => {
    await fc.assert(
      fc.property(
        fc.integer({ min: -5, max: 200 }),
        fc.integer({ min: -5, max: 200 }),
        fc.record({
          stat: fc.constant('max_active_rigs'),
          base: fc.integer({ min: 0, max: 10 }),
          per_level_add_every_n_levels: fc.integer({ min: 1, max: 10 }),
          add_value: fc.integer({ min: 1, max: 10 }),
        }),
        (a, b, scaling) => {
          const [lower, higher] = a <= b ? [a, b] : [b, a]
          const lowerCapacity = miningRigCapacityForLevel(lower, scaling)
          expect(Number.isInteger(lowerCapacity)).toBe(true)
          expect(lowerCapacity).toBeGreaterThanOrEqual(scaling.base)
          expect(miningRigCapacityForLevel(higher, scaling)).toBeGreaterThanOrEqual(lowerCapacity)
        },
      ),
    )
  })
})
