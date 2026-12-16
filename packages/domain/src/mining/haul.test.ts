import { describe, expect, it } from 'vitest'
import { miningHaulUnits } from './haul.js'

describe('miningHaulUnits', () => {
  it('is the rig cargo when the asteroid has more', () => {
    expect(miningHaulUnits(40, 1000)).toBe(40)
  })

  it('is the units left when the asteroid has fewer than the cargo', () => {
    expect(miningHaulUnits(40, 12)).toBe(12)
    expect(miningHaulUnits(40, 40)).toBe(40)
  })

  it('is 0 for an asteroid with nothing left, never negative', () => {
    expect(miningHaulUnits(40, 0)).toBe(0)
    expect(miningHaulUnits(40, -5)).toBe(0)
    expect(miningHaulUnits(0, 100)).toBe(0)
  })
})
