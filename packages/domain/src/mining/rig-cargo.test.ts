import { describe, expect, it } from 'vitest'
import { miningRigCargoForLevel } from './rig-cargo.js'

describe('miningRigCargoForLevel', () => {
  const scaling = { stat: 'rig_cargo_units', base: 150, per_level_add: 75 }

  it('gives the base at level 1 and grows with every level', () => {
    expect([1, 2, 3, 10].map((level) => miningRigCargoForLevel(level, scaling))).toEqual([
      150, 225, 300, 825,
    ])
  })

  it('rounds a fractional stat down to a whole unit', () => {
    // 150 * 1.25 = 187.5.
    expect(
      miningRigCargoForLevel(2, { stat: 'rig_cargo_units', base: 150, per_level_multiplier: 1.25 }),
    ).toBe(187)
  })

  it('treats levels below 1 as level 1 and rounds fractional levels down', () => {
    expect(miningRigCargoForLevel(0, scaling)).toBe(150)
    expect(miningRigCargoForLevel(2.9, scaling)).toBe(225)
  })
})
