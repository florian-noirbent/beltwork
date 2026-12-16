import { describe, expect, it } from 'vitest'
import { stationSlowdownReason, type StationEfficiency } from './efficiency.js'

/** The factors of a station, with the station factor of ADR-0007, section 7, at a floor of 250. */
function factors(
  powerPermille: number,
  heatPermille: number,
  lifeSupportDry = false,
  floorPermille = 250,
): Pick<
  StationEfficiency,
  'powerPermille' | 'heatPermille' | 'lifeSupportDry' | 'stationPermille'
> {
  return {
    powerPermille,
    heatPermille,
    lifeSupportDry,
    stationPermille: lifeSupportDry
      ? floorPermille
      : Math.max(floorPermille, Math.min(powerPermille, heatPermille)),
  }
}

describe('stationSlowdownReason (ADR-0007, section 7)', () => {
  it('names no reason at full speed', () => {
    expect(stationSlowdownReason(factors(1000, 1000))).toBe(null)
  })

  it.each([
    ['low_power', 636, 882],
    ['too_hot', 1000, 553],
    ['too_hot', 1000, 0],
    ['low_power', 0, 0],
    ['low_power', 700, 700],
    ['low_power', 100, 200],
  ] as const)(
    'names %s for a power factor of %i and a heat factor of %i',
    (reason, power, heat) => {
      expect(stationSlowdownReason(factors(power, heat))).toBe(reason)
    },
  )

  it('names no_water while life support is dry, whatever power and heat', () => {
    expect(stationSlowdownReason(factors(1000, 1000, true))).toBe('no_water')
    expect(stationSlowdownReason(factors(636, 882, true))).toBe('no_water')
  })

  it('names no reason when the floor is full speed, even with dry life support', () => {
    expect(stationSlowdownReason(factors(500, 400, true, 1000))).toBe(null)
    expect(stationSlowdownReason(factors(500, 400, false, 1000))).toBe(null)
  })
})
