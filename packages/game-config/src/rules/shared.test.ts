import { expect, it } from 'vitest'
import { statAtLevel } from './shared.js'

it('adds per_level_add_growth more with each level', () => {
  const scaling = { stat: 'a', base: 10, per_level_add: 6, per_level_add_growth: 6 }
  expect([1, 2, 3, 4, 12].map((level) => statAtLevel(scaling, level))).toEqual([
    10, 16, 28, 46, 406,
  ])
})
