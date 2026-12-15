import { describe, expect, it } from 'vitest'
import { formatMiningRate, launchMiningRateUnitsPerMin } from './miningRate'

describe('launchMiningRateUnitsPerMin', () => {
  it('multiplies the docks rate by the yield multiplier, to the millionth', () => {
    expect(launchMiningRateUnitsPerMin(65.4, 1.15)).toBe(75.21)
    // 57 * 1.3 is 74.10000000000001 in floating point.
    expect(launchMiningRateUnitsPerMin(57, 1.3)).toBe(74.1)
  })

  it('gives no rate without docks or without a yield multiplier', () => {
    expect(launchMiningRateUnitsPerMin(null, 1.15)).toBeNull()
    expect(launchMiningRateUnitsPerMin(65.4, undefined)).toBeNull()
  })
})

describe('formatMiningRate', () => {
  it('shows at most two decimals', () => {
    expect(formatMiningRate(60)).toBe('60 units/min')
    expect(formatMiningRate(84.694897)).toBe('84.69 units/min')
  })
})
