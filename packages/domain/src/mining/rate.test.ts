import type { LevelScaling } from '@beltwork/game-config'
import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { testMiningRig } from '../test-support/station-rules.js'
import {
  miningRateAtAsteroid,
  miningRateMultiplierForLevel,
  miningRateUnitsPerMin,
} from './rate.js'
import { arriveAtAsteroid, completeMining, launchMiningOperation } from './transitions.js'

/**
 * Copies of the config at the date of roadmap item `P5-02`: the docks' `mining_rate_multiplier`
 * entry of `buildings.json` and the `yield_multiplier` of each template of `asteroids.json`.
 * `apps/api/src/game-config-mining.test.ts` checks them against the real config.
 */
const docksRateScaling: LevelScaling = {
  stat: 'mining_rate_multiplier',
  base: 1,
  per_level_multiplier: 1.09,
}
const yieldMultipliers = {
  common_chondrite: 1,
  carbonaceous: 0.95,
  metal_rich: 1.15,
  conductor_veined: 1.05,
  icy_rare: 1.3,
} as const

describe('miningRateMultiplierForLevel', () => {
  it('is the docks stat at the level', () => {
    expect([1, 2, 3].map((level) => miningRateMultiplierForLevel(level, docksRateScaling))).toEqual(
      [1, 1.09, 1.09 ** 2],
    )
  })

  it('treats levels below 1 as level 1 and rounds fractional levels down', () => {
    expect(miningRateMultiplierForLevel(0, docksRateScaling)).toBe(1)
    expect(miningRateMultiplierForLevel(2.7, docksRateScaling)).toBe(1.09)
  })
})

describe('miningRateUnitsPerMin', () => {
  it('multiplies the rig speed by the docks and yield multipliers', () => {
    expect(
      miningRateUnitsPerMin({
        rigSpeedUnitsPerMin: 60,
        docksRateMultiplier: 1.1881,
        yieldMultiplier: 1.15,
      }),
    ).toBe(81.9789)
  })

  it('rounds the product to the nearest millionth', () => {
    // 60 * 1.09 ^ 2 is 71.28600000000002 in floating point.
    expect(
      miningRateUnitsPerMin({
        rigSpeedUnitsPerMin: 60,
        docksRateMultiplier: 1.09 ** 2,
        yieldMultiplier: 1,
      }),
    ).toBe(71.286)
    expect(
      miningRateUnitsPerMin({
        rigSpeedUnitsPerMin: 1,
        docksRateMultiplier: 1,
        yieldMultiplier: 1.0000004,
      }),
    ).toBe(1)
  })

  it('applies no yield multiplier for a template the config no longer has', () => {
    expect(
      miningRateUnitsPerMin({
        rigSpeedUnitsPerMin: 60,
        docksRateMultiplier: 1.09,
        yieldMultiplier: null,
      }),
    ).toBe(65.4)
  })

  it('is the docks rate, rounded, times the yield multiplier', () => {
    // Docks at level 5: 60 * 1.09 ^ 4 = 84.6948966, shown as 84.694897. At a yield of 1.15 the
    // exact product is 97.39913109, and the shown docks rate gives 97.39913155.
    const docksRate = miningRateUnitsPerMin({
      rigSpeedUnitsPerMin: 60,
      docksRateMultiplier: 1.09 ** 4,
      yieldMultiplier: 1,
    })
    expect(docksRate).toBe(84.694897)
    expect(miningRateAtAsteroid(docksRate, 1.15)).toBe(97.399132)
    expect(
      miningRateUnitsPerMin({
        rigSpeedUnitsPerMin: 60,
        docksRateMultiplier: 1.09 ** 4,
        yieldMultiplier: 1.15,
      }),
    ).toBe(97.399132)
  })

  it('equals the rate a client computes from the docks rate, for any factors', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 500 }),
        fc.double({ min: 0.5, max: 20, noNaN: true }),
        fc.option(fc.double({ min: 0.1, max: 3, noNaN: true }), { nil: null }),
        (rigSpeedUnitsPerMin, docksRateMultiplier, yieldMultiplier) => {
          const docksRate = miningRateUnitsPerMin({
            rigSpeedUnitsPerMin,
            docksRateMultiplier,
            yieldMultiplier: 1,
          })
          expect(
            miningRateUnitsPerMin({ rigSpeedUnitsPerMin, docksRateMultiplier, yieldMultiplier }),
          ).toBe(miningRateAtAsteroid(docksRate, yieldMultiplier))
        },
      ),
    )
  })

  it('never falls when the docks level grows', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 30 }),
        fc.integer({ min: 1, max: 30 }),
        fc.constantFrom(...Object.values(yieldMultipliers)),
        (a, b, yieldMultiplier) => {
          const [lower, higher] = a <= b ? [a, b] : [b, a]
          const rateAt = (level: number) =>
            miningRateUnitsPerMin({
              rigSpeedUnitsPerMin: testMiningRig.miningSpeedUnitsPerMin,
              docksRateMultiplier: miningRateMultiplierForLevel(level, docksRateScaling),
              yieldMultiplier,
            })
          expect(rateAt(higher)).toBeGreaterThanOrEqual(rateAt(lower))
        },
      ),
    )
  })
})

describe('hauls by template and docks level', () => {
  const LAUNCH = 1_000_000

  /**
   * A full 600 unit haul of the test rig, launched from docks at `level` to an asteroid of
   * `templateId` at the station's position (no flight), then arrived and mined out.
   */
  function haul(templateId: keyof typeof yieldMultipliers, level: number) {
    const launch = launchMiningOperation({
      id: 'op-1',
      at: LAUNCH,
      rig: testMiningRig,
      rigSlots: 1,
      docksRateMultiplier: miningRateMultiplierForLevel(level, docksRateScaling),
      activeOperations: 0,
      stationPosition: { x: 0, y: 0 },
      asteroid: {
        id: 'asteroid-1',
        templateId,
        yieldMultiplier: yieldMultipliers[templateId],
        position: { x: 0, y: 0 },
        remainingUnits: 10_000,
        isDepleted: false,
      },
      estimatedAsteroidRemainingUnits: 10_000,
      stationOverCapacity: false,
      launchUnderpowered: false,
    })
    if (!launch.ok) {
      throw new Error('launch refused')
    }
    const launched = launch.transition.operation
    const mining = arriveAtAsteroid(launched, LAUNCH).operation
    const minedOut = completeMining(mining, mining.phaseFinishAt!).operation
    return {
      reserved: launch.transition.asteroidChange?.units,
      rate: launched.miningRateUnitsPerMin,
      miningMs: mining.phaseFinishAt! - mining.phaseStartedAt,
      carried: minedOut.quantity,
    }
  }

  // Rate: the docks' rate, 60 * 1.09 ^ (level - 1) to the millionth, times the yield, to the
  // millionth. Mining time: ceil(600 / rate * 60 000) ms.
  it.each([
    ['common_chondrite', 1, 60, 600_000],
    ['common_chondrite', 2, 65.4, 550_459],
    ['common_chondrite', 5, 84.694897, 425_056],
    ['common_chondrite', 10, 130.313597, 276_257],
    ['carbonaceous', 1, 57, 631_579],
    ['carbonaceous', 10, 123.797917, 290_797],
    ['metal_rich', 1, 69, 521_740],
    ['metal_rich', 2, 75.21, 478_660],
    ['metal_rich', 10, 149.860637, 240_224],
    // 84.694897 * 1.05 = 88.92964185. The exact product of the three factors is 88.92964143.
    ['conductor_veined', 5, 88.929642, 404_815],
    ['icy_rare', 1, 78, 461_539],
    ['icy_rare', 10, 169.407676, 212_506],
  ] as const)(
    '%s from docks level %i mines at %d units per minute for %i ms, and carries the whole haul',
    (templateId, level, rate, miningMs) => {
      const result = haul(templateId, level)
      expect(result.rate).toBe(rate)
      expect(result.miningMs).toBe(miningMs)
      expect(result.reserved).toBe(testMiningRig.cargoUnits)
      expect(result.carried).toBe(testMiningRig.cargoUnits)
    },
  )
})
