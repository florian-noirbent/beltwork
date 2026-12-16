import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import type { ConstructionCurve } from '../construction/level-cost.js'
import {
  netWorthCalculator,
  paidBuildingLevel,
  rankNetWorths,
  type NetWorthHoldings,
  type NetWorthValuation,
} from './net-worth.js'

/** Storage as in the example of `constructionCost`: 50 metals and 25 carbon, multiplier 1.55. */
const storage: ConstructionCurve = {
  base_build_cost: { metals: 50, carbon_materials: 25 },
  base_build_time_sec: 60,
  upgrade_curve: { cost_multiplier_per_level: 1.55, time_multiplier_per_level: 1.2 },
}

const valuation: NetWorthValuation = {
  resourceValues: new Map([
    ['metals', 100],
    ['carbon_materials', 120],
    ['water', 150],
  ]),
  buildingCurves: new Map([['storage', storage]]),
}

const nothing: NetWorthHoldings = {
  walletCredits: 0,
  transitCredits: 0,
  inventory: {},
  freighterCargo: {},
  buildings: [],
}

describe('netWorthCalculator', () => {
  const netWorth = netWorthCalculator(valuation)

  it('counts the credits of the wallet and of the transit account', () => {
    expect(netWorth({ ...nothing, walletCredits: 1_000, transitCredits: 250 })).toEqual({
      credits: 1_250,
      inventoryCredits: 0,
      freighterCargoCredits: 0,
      buildingsCredits: 0,
      totalCredits: 1_250,
    })
  })

  it('values the inventory and the goods on freighters at the base values', () => {
    const worth = netWorth({
      ...nothing,
      inventory: { metals: 3, water: 2 },
      freighterCargo: { carbon_materials: 5 },
    })
    expect(worth.inventoryCredits).toBe(3 * 100 + 2 * 150)
    expect(worth.freighterCargoCredits).toBe(5 * 120)
    expect(worth.totalCredits).toBe(600 + 600)
  })

  it('counts every level of a building at the base values of its construction cost', () => {
    // Level 1: 50 metals, 25 carbon. Level 2: 78 metals, 39 carbon (77.5 and 38.75 rounded up).
    const level1 = 50 * 100 + 25 * 120
    const level2 = 78 * 100 + 39 * 120
    const built = (level: number) =>
      netWorth({ ...nothing, buildings: [{ buildingType: 'storage', level, status: 'idle' }] })
    expect(built(1).buildingsCredits).toBe(level1)
    expect(built(2).buildingsCredits).toBe(level1 + level2)
  })

  it('counts the level a building is constructing or upgrading to, whose cost is paid', () => {
    const level1 = 50 * 100 + 25 * 120
    const level2 = 78 * 100 + 39 * 120
    expect(
      netWorth({
        ...nothing,
        buildings: [
          { buildingType: 'storage', level: 0, status: 'constructing' },
          { buildingType: 'storage', level: 1, status: 'upgrading' },
        ],
      }).buildingsCredits,
    ).toBe(level1 + (level1 + level2))
  })

  it('gives nothing for a resource or a building that the config does not have', () => {
    const worth = netWorth({
      ...nothing,
      inventory: { unobtainium: 10 },
      freighterCargo: { unobtainium: 1 },
      buildings: [{ buildingType: 'warp_gate', level: 3, status: 'idle' }],
    })
    expect(worth.totalCredits).toBe(0)
  })

  it('does not depend on the order in which buildings are valued', () => {
    const fresh = netWorthCalculator(valuation)
    const holdings: NetWorthHoldings = {
      ...nothing,
      buildings: [{ buildingType: 'storage', level: 3, status: 'idle' }],
    }
    netWorth({ ...nothing, buildings: [{ buildingType: 'storage', level: 1, status: 'idle' }] })
    expect(netWorth(holdings)).toEqual(fresh(holdings))
  })

  it('saturates at Number.MAX_SAFE_INTEGER instead of losing precision', () => {
    const worth = netWorth({
      ...nothing,
      walletCredits: Number.MAX_SAFE_INTEGER,
      inventory: { metals: Number.MAX_SAFE_INTEGER },
    })
    expect(worth.inventoryCredits).toBe(Number.MAX_SAFE_INTEGER)
    expect(worth.totalCredits).toBe(Number.MAX_SAFE_INTEGER)
  })

  it('is the sum of its parts, each a whole number of at least zero', () => {
    const units = fc.dictionary(
      fc.constantFrom('metals', 'carbon_materials', 'water', 'other'),
      fc.integer({ min: 0, max: 1_000_000 }),
    )
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 1e12 }),
        fc.integer({ min: 0, max: 1e12 }),
        units,
        units,
        fc.integer({ min: 0, max: 8 }),
        (walletCredits, transitCredits, inventory, freighterCargo, level) => {
          const worth = netWorth({
            walletCredits,
            transitCredits,
            inventory,
            freighterCargo,
            buildings: [{ buildingType: 'storage', level, status: 'idle' }],
          })
          const parts = [
            worth.credits,
            worth.inventoryCredits,
            worth.freighterCargoCredits,
            worth.buildingsCredits,
          ]
          for (const part of parts) {
            expect(Number.isSafeInteger(part) && part >= 0).toBe(true)
          }
          expect(worth.totalCredits).toBe(parts.reduce((sum, part) => sum + part, 0))
        },
      ),
    )
  })
})

describe('paidBuildingLevel', () => {
  it('is the built level when idle and the next level otherwise', () => {
    expect(paidBuildingLevel({ buildingType: 'storage', level: 4, status: 'idle' })).toBe(4)
    expect(paidBuildingLevel({ buildingType: 'storage', level: 4, status: 'upgrading' })).toBe(5)
    expect(paidBuildingLevel({ buildingType: 'storage', level: 0, status: 'constructing' })).toBe(1)
  })
})

describe('rankNetWorths', () => {
  it('ranks a larger net worth higher and lets equal net worths share a rank', () => {
    const ranked = rankNetWorths([
      { playerId: 'cal', totalCredits: 500 },
      { playerId: 'ada', totalCredits: 900 },
      { playerId: 'ben', totalCredits: 500 },
      { playerId: 'dee', totalCredits: 100 },
    ])
    expect(ranked.map(({ playerId, rank }) => [rank, playerId])).toEqual([
      [1, 'ada'],
      [2, 'ben'],
      [2, 'cal'],
      [4, 'dee'],
    ])
  })

  it('keeps the other fields of a standing', () => {
    expect(rankNetWorths([{ playerId: 'ada', totalCredits: 1, name: 'Ada' }])).toEqual([
      { playerId: 'ada', totalCredits: 1, name: 'Ada', rank: 1 },
    ])
  })

  it('gives the same result whatever the input order', () => {
    const standing = fc.record({
      playerId: fc.string({ minLength: 1, maxLength: 4 }),
      totalCredits: fc.integer({ min: 0, max: 20 }),
    })
    const unique = fc.uniqueArray(standing, { selector: (one) => one.playerId, maxLength: 30 })
    fc.assert(
      fc.property(unique, fc.integer(), (standings, seed) => {
        const shuffled = [...standings].sort(
          (one, other) =>
            ((one.playerId.charCodeAt(0) * seed) % 7) - ((other.playerId.charCodeAt(0) * seed) % 7),
        )
        const ranked = rankNetWorths(standings)
        expect(rankNetWorths(shuffled)).toEqual(ranked)
        ranked.forEach((entry, index) => {
          const above = ranked.filter((other) => other.totalCredits > entry.totalCredits)
          expect(entry.rank).toBe(above.length + 1)
          if (index > 0) {
            expect(entry.totalCredits).toBeLessThanOrEqual(ranked[index - 1]?.totalCredits ?? 0)
          }
        })
      }),
    )
  })
})
