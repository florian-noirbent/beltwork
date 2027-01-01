import type { LevelScaling } from '@beltwork/game-config'
import * as fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { DomainError } from '../errors.js'
import { evaluateStat, findLevelScaling } from './level-scaling.js'

/** Entries of each form with non-negative base and growth, as the repository config uses. */
const levelScalingArbitrary: fc.Arbitrary<LevelScaling> = fc.oneof(
  fc.record({
    stat: fc.constant('multiplied'),
    base: fc.double({ min: 0, max: 1_000, noNaN: true }),
    per_level_multiplier: fc.double({ min: 1, max: 2, noNaN: true }),
  }),
  fc.record({
    stat: fc.constant('added'),
    base: fc.double({ min: -1_000, max: 1_000, noNaN: true }),
    per_level_add: fc.double({ min: 0, max: 100, noNaN: true }),
  }),
  fc.record({
    stat: fc.constant('added with growth'),
    base: fc.double({ min: -1_000, max: 1_000, noNaN: true }),
    per_level_add: fc.double({ min: 0, max: 100, noNaN: true }),
    per_level_add_growth: fc.double({ min: 0.001, max: 100, noNaN: true }),
  }),
  fc.record({
    stat: fc.constant('stepped'),
    base: fc.integer({ min: 0, max: 10 }),
    per_level_add_every_n_levels: fc.integer({ min: 1, max: 5 }),
    add_value: fc.integer({ min: 1, max: 5 }),
  }),
  fc.record({
    stat: fc.constant('stepped from a level'),
    base: fc.integer({ min: 0, max: 10 }),
    first_add_level: fc.integer({ min: 2, max: 20 }),
    per_level_add_every_n_levels: fc.integer({ min: 1, max: 5 }),
    add_value: fc.integer({ min: 1, max: 5 }),
  }),
)

describe('evaluateStat', () => {
  it('multiplies by per_level_multiplier for each level above the first', () => {
    const scaling: LevelScaling = {
      stat: 'power_generation_kw',
      base: 100,
      per_level_multiplier: 2,
    }
    expect([1, 2, 3, 4].map((level) => evaluateStat(scaling, level))).toEqual([100, 200, 400, 800])
  })

  it('adds per_level_add for each level above the first', () => {
    const scaling: LevelScaling = { stat: 'inventory_capacity_m3', base: 60, per_level_add: 40 }
    expect([1, 2, 3].map((level) => evaluateStat(scaling, level))).toEqual([60, 100, 140])
  })

  it('adds per_level_add_growth more with each level', () => {
    const scaling: LevelScaling = {
      stat: 'inventory_capacity_m3',
      base: 10,
      per_level_add: 6,
      per_level_add_growth: 6,
    }
    expect([1, 2, 3, 4, 5].map((level) => evaluateStat(scaling, level))).toEqual([
      10, 16, 28, 46, 70,
    ])
  })

  it('adds add_value once every per_level_add_every_n_levels levels above the first', () => {
    const scaling: LevelScaling = {
      stat: 'max_active_rigs',
      base: 1,
      per_level_add_every_n_levels: 3,
      add_value: 1,
    }
    expect([1, 2, 3, 4, 5, 6, 7].map((level) => evaluateStat(scaling, level))).toEqual([
      1, 1, 1, 2, 2, 2, 3,
    ])
  })

  it.each([
    [3, [1, 1, 2, 2, 2, 2, 3, 3, 3, 3]],
    [5, [1, 1, 1, 1, 2, 2, 2, 2, 3, 3]],
    [8, [1, 1, 1, 1, 1, 1, 1, 2, 2, 2]],
  ])('adds add_value first at first_add_level %i', (firstAddLevel, expected) => {
    const scaling: LevelScaling = {
      stat: 'max_active_rigs',
      base: 1,
      first_add_level: firstAddLevel,
      per_level_add_every_n_levels: 4,
      add_value: 1,
    }
    expect(expected.map((_, index) => evaluateStat(scaling, index + 1))).toEqual(expected)
  })

  it('gives the base value at level 1 for every form', async () => {
    await fc.assert(
      fc.property(levelScalingArbitrary, (scaling) => {
        // `===` and not `toBe`: an additive base of -0 gives 0 at level 1, which is the same value.
        expect(evaluateStat(scaling, 1) === scaling.base).toBe(true)
      }),
    )
  })

  it('never decreases with level when the growth is not negative', async () => {
    await fc.assert(
      fc.property(
        levelScalingArbitrary,
        fc.integer({ min: 1, max: 30 }),
        fc.integer({ min: 1, max: 30 }),
        (scaling, a, b) => {
          const [lower, higher] = a <= b ? [a, b] : [b, a]
          expect(evaluateStat(scaling, higher)).toBeGreaterThanOrEqual(evaluateStat(scaling, lower))
        },
      ),
    )
  })

  it('throws invalid_level for a level that is not a whole number of at least 1', () => {
    const scaling: LevelScaling = { stat: 'inventory_capacity_m3', base: 60, per_level_add: 40 }
    for (const level of [0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(() => evaluateStat(scaling, level)).toThrow(DomainError)
      try {
        evaluateStat(scaling, level)
      } catch (error) {
        expect((error as DomainError).code).toBe('invalid_level')
      }
    }
  })
})

describe('findLevelScaling', () => {
  it('finds the entry of a stat, or undefined', () => {
    const entries: LevelScaling[] = [
      { stat: 'a', base: 1, per_level_add: 1 },
      { stat: 'b', base: 2, per_level_multiplier: 1.5 },
    ]
    expect(findLevelScaling(entries, 'b')).toBe(entries[1])
    expect(findLevelScaling(entries, 'c')).toBeUndefined()
  })
})
