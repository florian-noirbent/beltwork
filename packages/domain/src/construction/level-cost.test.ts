import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { expectDomainError } from '../test-support/expect-domain-error.js'
import {
  constructionCost,
  constructionDurationMs,
  type ConstructionCurve,
  type ResourceQuantities,
} from './level-cost.js'

/**
 * A building's curve as `gameconfig/buildings.json` had it in `P2-01`, with values computed by
 * hand from it.
 */
type BuildingCase = {
  id: string
  curve: ConstructionCurve
  /** Cost and duration in seconds at levels 1, 2, 3 and `max_level`. */
  expected: { level: number; cost: ResourceQuantities; seconds: number }[]
}

function curve(
  baseCost: Record<string, number>,
  baseSeconds: number,
  costMultiplier: number,
  timeMultiplier: number,
): ConstructionCurve {
  return {
    base_build_cost: baseCost,
    base_build_time_sec: baseSeconds,
    upgrade_curve: {
      cost_multiplier_per_level: costMultiplier,
      time_multiplier_per_level: timeMultiplier,
    },
  }
}

/**
 * Every building of `gameconfig/buildings.json`, with the curves it had when `P2-01` wrote the
 * rules. They are copies: the domain may not load the config, so a later tuning of the file does
 * not change them, and they stay a test of the formula. The API checks the rules against the
 * real file (`apps/api/src/game-config-construction.test.ts`). The expected values are the exact
 * products, rounded up: for example the storage's metals at level 2 are 50 * 1.55 = 77.5, so 78,
 * and the fusion reactor's metals at level 3 are 80 * 1.6^2 = 204.8, so 205.
 */
const BUILDINGS: BuildingCase[] = [
  {
    id: 'fusion_reactor',
    curve: curve({ metals: 80, conductors: 30, carbon_materials: 20 }, 180, 1.6, 1.45),
    expected: [
      { level: 1, cost: { metals: 80, conductors: 30, carbon_materials: 20 }, seconds: 180 },
      { level: 2, cost: { metals: 128, conductors: 48, carbon_materials: 32 }, seconds: 261 },
      { level: 3, cost: { metals: 205, conductors: 77, carbon_materials: 52 }, seconds: 379 },
      {
        level: 10,
        cost: { metals: 5498, conductors: 2062, carbon_materials: 1375 },
        seconds: 5101,
      },
    ],
  },
  {
    id: 'storage',
    curve: curve({ metals: 50, carbon_materials: 25 }, 120, 1.55, 1.4),
    expected: [
      { level: 1, cost: { metals: 50, carbon_materials: 25 }, seconds: 120 },
      { level: 2, cost: { metals: 78, carbon_materials: 39 }, seconds: 168 },
      { level: 3, cost: { metals: 121, carbon_materials: 61 }, seconds: 236 },
      { level: 12, cost: { metals: 6204, carbon_materials: 3102 }, seconds: 4860 },
    ],
  },
  {
    id: 'life_support',
    curve: curve({ metals: 35, conductors: 20, water: 80 }, 140, 1.5, 1.35),
    expected: [
      { level: 1, cost: { metals: 35, conductors: 20, water: 80 }, seconds: 140 },
      { level: 2, cost: { metals: 53, conductors: 30, water: 120 }, seconds: 189 },
      { level: 3, cost: { metals: 79, conductors: 45, water: 180 }, seconds: 256 },
      { level: 10, cost: { metals: 1346, conductors: 769, water: 3076 }, seconds: 2086 },
    ],
  },
  {
    id: 'scanner_survey',
    curve: curve({ metals: 30, conductors: 35 }, 110, 1.52, 1.35),
    expected: [
      { level: 1, cost: { metals: 30, conductors: 35 }, seconds: 110 },
      { level: 2, cost: { metals: 46, conductors: 54 }, seconds: 149 },
      { level: 3, cost: { metals: 70, conductors: 81 }, seconds: 201 },
      { level: 8, cost: { metals: 563, conductors: 657 }, seconds: 899 },
    ],
  },
  {
    id: 'refinery',
    curve: curve({ metals: 70, conductors: 25, carbon_materials: 20 }, 200, 1.58, 1.42),
    expected: [
      { level: 1, cost: { metals: 70, conductors: 25, carbon_materials: 20 }, seconds: 200 },
      { level: 2, cost: { metals: 111, conductors: 40, carbon_materials: 32 }, seconds: 284 },
      { level: 3, cost: { metals: 175, conductors: 63, carbon_materials: 50 }, seconds: 404 },
      {
        level: 10,
        cost: { metals: 4296, conductors: 1535, carbon_materials: 1228 },
        seconds: 4695,
      },
    ],
  },
  {
    id: 'assembler',
    curve: curve({ metals: 90, conductors: 45, carbon_materials: 30 }, 260, 1.62, 1.46),
    expected: [
      { level: 1, cost: { metals: 90, conductors: 45, carbon_materials: 30 }, seconds: 260 },
      { level: 2, cost: { metals: 146, conductors: 73, carbon_materials: 49 }, seconds: 380 },
      { level: 3, cost: { metals: 237, conductors: 119, carbon_materials: 79 }, seconds: 555 },
      {
        level: 10,
        cost: { metals: 6917, conductors: 3459, carbon_materials: 2306 },
        seconds: 7837,
      },
    ],
  },
  {
    id: 'mining_docks',
    curve: curve({ metals: 85, conductors: 20, carbon_materials: 30 }, 220, 1.6, 1.43),
    expected: [
      { level: 1, cost: { metals: 85, conductors: 20, carbon_materials: 30 }, seconds: 220 },
      { level: 2, cost: { metals: 136, conductors: 32, carbon_materials: 48 }, seconds: 315 },
      { level: 3, cost: { metals: 218, conductors: 52, carbon_materials: 77 }, seconds: 450 },
      {
        level: 10,
        cost: { metals: 5842, conductors: 1375, carbon_materials: 2062 },
        seconds: 5502,
      },
    ],
  },
  {
    id: 'radiators',
    curve: curve({ metals: 55, water: 40 }, 130, 1.5, 1.34),
    expected: [
      { level: 1, cost: { metals: 55, water: 40 }, seconds: 130 },
      { level: 2, cost: { metals: 83, water: 60 }, seconds: 175 },
      { level: 3, cost: { metals: 124, water: 90 }, seconds: 234 },
      { level: 10, cost: { metals: 2115, water: 1538 }, seconds: 1811 },
    ],
  },
]

const TABLE = BUILDINGS.flatMap(({ id, curve, expected }) =>
  expected.map((row) => ({ id, curve, ...row })),
)

/**
 * Curves with whole base amounts and multipliers of two decimals of at least 1, as the config
 * writes them.
 */
const curveArbitrary: fc.Arbitrary<ConstructionCurve> = fc
  .record({
    metals: fc.integer({ min: 1, max: 1_000 }),
    seconds: fc.integer({ min: 1, max: 3_600 }),
    costHundredths: fc.integer({ min: 100, max: 300 }),
    timeHundredths: fc.integer({ min: 100, max: 300 }),
  })
  .map(({ metals, seconds, costHundredths, timeHundredths }) =>
    curve({ metals }, seconds, costHundredths / 100, timeHundredths / 100),
  )

const levelArbitrary = fc.integer({ min: 1, max: 14 })

describe('constructionCost', () => {
  it.each(TABLE)('costs what $id needs at level $level', ({ curve, level, cost }) => {
    expect(constructionCost(curve, level)).toEqual(cost)
  })

  it('keeps the resources in config order', () => {
    const reactor = BUILDINGS[0]?.curve
    expect(reactor).toBeDefined()
    expect(Object.keys(constructionCost(reactor as ConstructionCurve, 4))).toEqual([
      'metals',
      'conductors',
      'carbon_materials',
    ])
  })

  it('does not round a whole product up past itself because of floating point', () => {
    // 100 * 1.1 ** 2 is 121.00000000000001 in floating point; the exact product is 121.
    expect(constructionCost(curve({ metals: 100 }, 1, 1.1, 1), 3)).toEqual({ metals: 121 })
  })

  it('never decreases as the level grows', () => {
    fc.assert(
      fc.property(curveArbitrary, levelArbitrary, (anyCurve, level) => {
        const lower = constructionCost(anyCurve, level).metals ?? 0
        const higher = constructionCost(anyCurve, level + 1).metals ?? 0
        expect(higher).toBeGreaterThanOrEqual(lower)
      }),
    )
  })

  it('grows with every level when base * (multiplier - 1) is at least one unit', () => {
    fc.assert(
      fc.property(curveArbitrary, levelArbitrary, (anyCurve, level) => {
        const base = anyCurve.base_build_cost.metals ?? 0
        const multiplier = anyCurve.upgrade_curve.cost_multiplier_per_level
        fc.pre(base * (multiplier - 1) >= 1)
        const lower = constructionCost(anyCurve, level).metals ?? 0
        expect(constructionCost(anyCurve, level + 1).metals).toBeGreaterThan(lower)
      }),
    )
  })

  it('grows with every level for every building of the table', () => {
    for (const { curve: buildingCurve } of BUILDINGS) {
      for (let level = 1; level < 12; level += 1) {
        const lower = constructionCost(buildingCurve, level)
        const higher = constructionCost(buildingCurve, level + 1)
        for (const [resourceId, amount] of Object.entries(lower)) {
          expect(higher[resourceId]).toBeGreaterThan(amount)
        }
      }
    }
  })

  it('throws invalid_level for a level that is not a whole number of at least 1', () => {
    for (const level of [0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
      expectDomainError(
        () => constructionCost(curve({ metals: 1 }, 1, 1, 1), level),
        'invalid_level',
      )
    }
  })
})

/** The storage curve of the table with the given extra level costs. */
function storageWith(extraCosts: ConstructionCurve['level_extra_costs']): ConstructionCurve {
  return {
    ...curve({ metals: 50, carbon_materials: 25 }, 120, 1.55, 1.4),
    level_extra_costs: extraCosts,
  }
}

/** Storage with 2 station parts from level 5, growing by 1.5 per level, the form of `P3-09`. */
const storageWithParts = storageWith([
  { from_level: 5, cost: { station_parts: 2 }, cost_multiplier_per_level: 1.5 },
])

describe('constructionCost with level_extra_costs (P3-09)', () => {
  // Hand-computed: the storage rows of the table, plus 2 * 1.5 ^ (level - 5) station parts from
  // level 5 on, rounded up: 2, 3, 4.5 so 5, and 2 * 1.5 ^ 7 = 34.17 so 35 at level 12.
  it.each([
    { level: 1, cost: { metals: 50, carbon_materials: 25 } },
    { level: 4, cost: { metals: 187, carbon_materials: 94 } },
    { level: 5, cost: { metals: 289, carbon_materials: 145, station_parts: 2 } },
    { level: 6, cost: { metals: 448, carbon_materials: 224, station_parts: 3 } },
    { level: 7, cost: { metals: 694, carbon_materials: 347, station_parts: 5 } },
    { level: 12, cost: { metals: 6204, carbon_materials: 3102, station_parts: 35 } },
  ])('costs storage with station parts $cost at level $level', ({ level, cost }) => {
    expect(constructionCost(storageWithParts, level)).toEqual(cost)
  })

  it('adds nothing below from_level: the cost equals the curve alone', () => {
    const plain = storageWith(undefined)
    for (let level = 1; level < 5; level += 1) {
      expect(constructionCost(storageWithParts, level)).toEqual(constructionCost(plain, level))
    }
    expect(constructionCost(storageWith([]), 9)).toEqual(constructionCost(plain, 9))
  })

  it('puts the base resources first, then the new resources of each reached extra cost', () => {
    const building = storageWith([
      { from_level: 3, cost: { rig_kits: 1, metals: 10 }, cost_multiplier_per_level: 1 },
      { from_level: 2, cost: { station_parts: 1 }, cost_multiplier_per_level: 1 },
    ])
    expect(Object.keys(constructionCost(building, 2))).toEqual([
      'metals',
      'carbon_materials',
      'station_parts',
    ])
    expect(Object.keys(constructionCost(building, 3))).toEqual([
      'metals',
      'carbon_materials',
      'rig_kits',
      'station_parts',
    ])
  })

  it('sums a resource that the curve and extra costs both name, each part rounded up alone', () => {
    const building = storageWith([
      { from_level: 2, cost: { metals: 3 }, cost_multiplier_per_level: 1.5 },
      { from_level: 3, cost: { metals: 1 }, cost_multiplier_per_level: 1.25 },
    ])
    // Level 3: 50 * 1.55 ^ 2 = 120.125 so 121, 3 * 1.5 = 4.5 so 5, and 1.
    expect(constructionCost(building, 3).metals).toBe(127)
    // Level 4: 187, 3 * 1.5 ^ 2 = 6.75 so 7, and 1.25 so 2.
    expect(constructionCost(building, 4).metals).toBe(196)
  })

  it('does not round a whole extra amount up past itself because of floating point', () => {
    const building = storageWith([
      { from_level: 2, cost: { station_parts: 100 }, cost_multiplier_per_level: 1.1 },
    ])
    expect(constructionCost(building, 4).station_parts).toBe(121)
  })

  it('never decreases as the level grows, for any resource', () => {
    const extraArbitrary = fc.record({
      from_level: fc.integer({ min: 2, max: 10 }),
      cost: fc.record({ station_parts: fc.integer({ min: 1, max: 100 }) }),
      cost_multiplier_per_level: fc.integer({ min: 100, max: 300 }).map((value) => value / 100),
    })
    fc.assert(
      fc.property(
        curveArbitrary,
        fc.array(extraArbitrary, { maxLength: 3 }),
        levelArbitrary,
        (anyCurve, extraCosts, level) => {
          const building = { ...anyCurve, level_extra_costs: extraCosts }
          const lower = constructionCost(building, level)
          const higher = constructionCost(building, level + 1)
          for (const [resourceId, amount] of Object.entries(lower)) {
            expect(higher[resourceId]).toBeGreaterThanOrEqual(amount)
          }
        },
      ),
    )
  })

  it('throws invalid_level for a level that is not a whole number, whatever the costs name', () => {
    const empty: ConstructionCurve = {
      ...curve({}, 1, 1, 1),
      level_extra_costs: [
        { from_level: 2, cost: { station_parts: 1 }, cost_multiplier_per_level: 1 },
      ],
    }
    for (const level of [0, 2.5, Number.NaN]) {
      expectDomainError(() => constructionCost(empty, level), 'invalid_level')
    }
  })

  it('leaves the duration to the time curve alone', () => {
    for (let level = 1; level <= 12; level += 1) {
      expect(constructionDurationMs(storageWithParts, level)).toBe(
        constructionDurationMs(storageWith(undefined), level),
      )
    }
  })
})

/**
 * The mining docks curve of `P2-01` with the rig slots and rig kits of `P5-07`: one slot at level
 * 1 and one more every 2 levels, so a slot is added at levels 3, 5, 7 and 9, and each new slot
 * costs 4 rig kits, growing by 1.5 per slot.
 */
const docksWithRigKits: ConstructionCurve = {
  ...curve({ metals: 85, conductors: 20, carbon_materials: 30 }, 220, 1.6, 1.43),
  level_scaling: [
    { stat: 'max_active_rigs', base: 1, per_level_add_every_n_levels: 2, add_value: 1 },
    { stat: 'mining_rate_multiplier', base: 1, per_level_multiplier: 1.09 },
  ],
  stat_increase_costs: [
    { stat: 'max_active_rigs', cost: { rig_kits: 4 }, cost_multiplier_per_increase: 1.5 },
  ],
}

describe('constructionCost with stat_increase_costs (P5-07)', () => {
  const docksAlone: ConstructionCurve = { ...docksWithRigKits, stat_increase_costs: undefined }

  // Hand-computed: 4 * 1.5 ^ (k - 1) rig kits at the k-th level that adds a rig slot, rounded up:
  // 4, 6, 9 and 13.5 so 14.
  it.each([
    { level: 1, rigKits: undefined },
    { level: 2, rigKits: undefined },
    { level: 3, rigKits: 4 },
    { level: 4, rigKits: undefined },
    { level: 5, rigKits: 6 },
    { level: 6, rigKits: undefined },
    { level: 7, rigKits: 9 },
    { level: 8, rigKits: undefined },
    { level: 9, rigKits: 14 },
    { level: 10, rigKits: undefined },
  ])('costs the docks $rigKits rig kits at level $level', ({ level, rigKits }) => {
    const curveCost = constructionCost(docksAlone, level)
    expect(constructionCost(docksWithRigKits, level)).toEqual(
      rigKits === undefined ? curveCost : { ...curveCost, rig_kits: rigKits },
    )
  })

  it('gives the upgrade to level 3 its curve cost and the rig kits of the new slot', () => {
    expect(constructionCost(docksWithRigKits, 3)).toEqual({
      metals: 218,
      conductors: 52,
      carbon_materials: 77,
      rig_kits: 4,
    })
  })

  it('charges every level of a stat that rises at every level', () => {
    const building: ConstructionCurve = {
      ...docksWithRigKits,
      stat_increase_costs: [
        {
          stat: 'mining_rate_multiplier',
          cost: { station_parts: 2 },
          cost_multiplier_per_increase: 2,
        },
      ],
    }
    expect(constructionCost(building, 1).station_parts).toBeUndefined()
    expect(constructionCost(building, 2).station_parts).toBe(2)
    expect(constructionCost(building, 4).station_parts).toBe(8)
  })

  it('sums a resource that the curve also names, each part rounded up alone', () => {
    const building: ConstructionCurve = {
      ...docksWithRigKits,
      stat_increase_costs: [
        { stat: 'max_active_rigs', cost: { metals: 3 }, cost_multiplier_per_increase: 1.5 },
      ],
    }
    // Level 5: 85 * 1.6 ^ 4 = 557.056 so 558, and the second slot 3 * 1.5 = 4.5 so 5.
    expect(constructionCost(building, 5).metals).toBe(563)
  })

  it('throws when the building does not scale the stat, which the config schema refuses', () => {
    const building: ConstructionCurve = { ...docksWithRigKits, level_scaling: undefined }
    expect(() => constructionCost(building, 3)).toThrow(/max_active_rigs/)
  })

  it('leaves the duration to the time curve alone', () => {
    for (let level = 1; level <= 10; level += 1) {
      expect(constructionDurationMs(docksWithRigKits, level)).toBe(
        constructionDurationMs(docksAlone, level),
      )
    }
  })
})

describe('constructionDurationMs', () => {
  it.each(TABLE)('takes the right time for $id at level $level', ({ curve, level, seconds }) => {
    expect(constructionDurationMs(curve, level)).toBe(seconds * 1000)
  })

  it('rounds up to a whole second', () => {
    // 10 * 1.25 = 12.5 seconds.
    expect(constructionDurationMs(curve({ metals: 1 }, 10, 1, 1.25), 2)).toBe(13_000)
    // A fractional base time is rounded up too.
    expect(constructionDurationMs(curve({ metals: 1 }, 0.2, 1, 1), 1)).toBe(1_000)
  })

  it('never decreases as the level grows, and grows when base * (multiplier - 1) >= 1 s', () => {
    fc.assert(
      fc.property(curveArbitrary, levelArbitrary, (anyCurve, level) => {
        const lower = constructionDurationMs(anyCurve, level)
        const higher = constructionDurationMs(anyCurve, level + 1)
        expect(higher).toBeGreaterThanOrEqual(lower)
        const { base_build_time_sec: base, upgrade_curve: growth } = anyCurve
        if (base * (growth.time_multiplier_per_level - 1) >= 1) {
          expect(higher).toBeGreaterThan(lower)
        }
      }),
    )
  })

  it('grows with every level for every building of the table', () => {
    for (const { curve: buildingCurve } of BUILDINGS) {
      for (let level = 1; level < 12; level += 1) {
        expect(constructionDurationMs(buildingCurve, level + 1)).toBeGreaterThan(
          constructionDurationMs(buildingCurve, level),
        )
      }
    }
  })

  it('throws invalid_level for a level that is not a whole number of at least 1', () => {
    expectDomainError(
      () => constructionDurationMs(curve({ metals: 1 }, 1, 1, 1), 0),
      'invalid_level',
    )
  })
})
