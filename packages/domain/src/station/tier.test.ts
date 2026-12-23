import { describe, expect, it } from 'vitest'
import { stationTier } from './tier.js'

const tiers = [
  { tier: 1, min_total_levels: 0 },
  { tier: 2, min_total_levels: 12 },
  { tier: 3, min_total_levels: 30 },
  { tier: 4, min_total_levels: 55 },
]

const levels = (...values: number[]) => values.map((level) => ({ level }))

describe('stationTier', () => {
  it('gives the first tier to a new station and to a station without buildings', () => {
    expect(stationTier(levels(1, 1, 1, 1), tiers)).toBe(1)
    expect(stationTier([], tiers)).toBe(1)
  })

  it('reaches a tier exactly at its threshold', () => {
    expect(stationTier(levels(5, 6), tiers)).toBe(1)
    expect(stationTier(levels(6, 6), tiers)).toBe(2)
    expect(stationTier(levels(10, 10, 10), tiers)).toBe(3)
    expect(stationTier(levels(10, 10, 10, 10, 10, 5), tiers)).toBe(4)
  })

  it('counts a building under construction as no level', () => {
    expect(stationTier(levels(6, 5, 0), tiers)).toBe(1)
  })

  it('falls back to tier 1 without tiers', () => {
    expect(stationTier(levels(40), [])).toBe(1)
  })
})
