import { describe, expect, it } from 'vitest'
import { testStationRules as rules } from '../test-support/station-rules.js'
import { BUILDING_LEVEL_EFFECT_KINDS, buildingLevelEffects } from './level-effects.js'
import type { StationRules } from './rules.js'

describe('buildingLevelEffects', () => {
  it.each([
    // 120 kW * 1.28 = 153.6 kW.
    ['fusion_reactor', 1, 2, 'power_generation_w', 120_000, 153_600],
    // round(3 600 * 1.18) = 4 248 mhps, and round(3 600 * 1.18^9) = 15 968 at level 10.
    ['radiators', 1, 2, 'heat_dissipation_mhps', 3_600, 4_248],
    ['radiators', 9, 10, 'heat_dissipation_mhps', 13_532, 15_968],
    // 60 m3 plus 40 m3 per level.
    ['storage', 1, 2, 'storage_capacity_cm3', 60_000_000, 100_000_000],
    // 1 plus 1 per level.
    ['life_support', 3, 4, 'factory_level_gate', 3, 4],
  ] as const)('gives %s from level %i to %i its %s', (type, current, next, kind, from, to) => {
    expect(buildingLevelEffects(type, current, next, rules)).toEqual([
      { kind, current: from, next: to },
    ])
  })

  it('counts a building under construction as giving nothing yet', () => {
    expect(buildingLevelEffects('storage', 0, 1, rules)).toEqual([
      { kind: 'storage_capacity_cm3', current: 0, next: 60_000_000 },
    ])
    expect(buildingLevelEffects('fusion_reactor', 0, 1, rules)).toEqual([
      { kind: 'power_generation_w', current: 0, next: 120_000 },
    ])
  })

  it('gives no effect for a building type without a constraint stat', () => {
    expect(buildingLevelEffects('refinery', 1, 2, rules)).toEqual([])
    expect(buildingLevelEffects('mining_docks', 1, 2, rules)).toEqual([])
    expect(buildingLevelEffects('unknown_type', 1, 2, rules)).toEqual([])
  })

  it('lists every stat of a type that gives several, in the order of the kinds', () => {
    const habitat: StationRules = {
      ...rules,
      storage: {
        ...rules.storage,
        capacityScaling: new Map([['habitat', { stat: 'capacity', base: 1, per_level_add: 1 }]]),
      },
      lifeSupport: {
        gateScaling: new Map([['habitat', { stat: 'gate', base: 2, per_level_add: 0 }]]),
      },
    }
    expect(buildingLevelEffects('habitat', 1, 2, habitat).map((effect) => effect.kind)).toEqual(
      BUILDING_LEVEL_EFFECT_KINDS.slice(2),
    )
  })
})
