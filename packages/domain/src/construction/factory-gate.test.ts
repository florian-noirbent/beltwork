import * as fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import {
  allowedFactoryLevel,
  buildingFactoryGate,
  type FactoryGateScaling,
} from './factory-gate.js'

// The gate of life support in gameconfig/buildings.json: 1, plus 1 per level.
const gateScaling: FactoryGateScaling = new Map([
  ['life_support', { stat: 'max_factory_level_gate', base: 1, per_level_add: 1 }],
])

describe('buildingFactoryGate', () => {
  it('is the gate stat of a built gate building at its level, rounded down', () => {
    expect(buildingFactoryGate({ buildingType: 'life_support', level: 4 }, gateScaling)).toBe(4)
    const scaling: FactoryGateScaling = new Map([
      ['life_support', { stat: 'max_factory_level_gate', base: 1.5, per_level_multiplier: 1.5 }],
    ])
    expect(buildingFactoryGate({ buildingType: 'life_support', level: 3 }, scaling)).toBe(3)
  })

  it('is 0 for a gate building under construction and for any other building', () => {
    expect(buildingFactoryGate({ buildingType: 'life_support', level: 0 }, gateScaling)).toBe(0)
    expect(buildingFactoryGate({ buildingType: 'storage', level: 4 }, gateScaling)).toBe(0)
  })
})

describe('allowedFactoryLevel', () => {
  it('allows a factory the level of life support, at every level', () => {
    for (let level = 1; level <= 10; level += 1) {
      expect(allowedFactoryLevel(new Map([['life_support', level]]), gateScaling)).toBe(level)
    }
  })

  it('allows nothing without built life support', () => {
    expect(allowedFactoryLevel(new Map([['storage', 4]]), gateScaling)).toBe(0)
    // Under construction, life support has level 0 and allows nothing yet.
    expect(allowedFactoryLevel(new Map([['life_support', 0]]), gateScaling)).toBe(0)
  })

  it('rounds a gate that is not whole down, and takes the largest of several gate buildings', () => {
    const scaling: FactoryGateScaling = new Map([
      ['life_support', { stat: 'max_factory_level_gate', base: 1.5, per_level_multiplier: 1.5 }],
      ['habitat', { stat: 'max_factory_level_gate', base: 2, per_level_add: 0 }],
    ])
    // 1.5 * 1.5 ^ 2 = 3.375.
    expect(allowedFactoryLevel(new Map([['life_support', 3]]), scaling)).toBe(3)
    expect(
      allowedFactoryLevel(
        new Map([
          ['life_support', 1],
          ['habitat', 1],
        ]),
        scaling,
      ),
    ).toBe(2)
  })

  it('never falls when life support gains a level', async () => {
    await fc.assert(
      fc.property(fc.integer({ min: 1, max: 99 }), (level) => {
        const below = allowedFactoryLevel(new Map([['life_support', level]]), gateScaling)
        const above = allowedFactoryLevel(new Map([['life_support', level + 1]]), gateScaling)
        expect(above).toBeGreaterThanOrEqual(below)
      }),
    )
  })
})
