import * as fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import type { ConstructionCurve } from '../construction/level-cost.js'
import { buildStationBuilding, type BuildingConstruction } from '../station/commands/build.js'
import { cancelStationConstruction } from '../station/commands/cancel.js'
import { upgradeStationBuilding } from '../station/commands/upgrade.js'
import type { StationState } from '../station/state.js'
import { quantityMap } from '../test-support/quantity-map.js'
import { testStationRules } from '../test-support/station-rules.js'
import { deliveryTrip, tradeTrip } from '../test-support/trade-trips.js'
import {
  netWorthCalculator,
  paidBuildingLevel,
  rankNetWorths,
  stationNetWorthHoldings,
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
  waitingBuilds: [],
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

  it('is the sum of its parts, each a whole number of at least zero', async () => {
    const units = fc.dictionary(
      fc.constantFrom('metals', 'carbon_materials', 'water', 'other'),
      fc.integer({ min: 0, max: 1_000_000 }),
    )
    await fc.assert(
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
            waitingBuilds: [],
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

describe('net worth across the construction commands', () => {
  const storageDefinition: BuildingConstruction = {
    ...storage,
    max_level: 12,
    unlock_prereqs: { buildings_required: [] },
  }
  const definitions = new Map([['storage', storageDefinition]])
  const netWorth = netWorthCalculator(valuation)
  const AT = 60_000

  const holdingsOf = stationNetWorthHoldings

  const empty: StationState = {
    id: 'station-1',
    playerId: 'player-1',
    position: { x: 0, y: 0 },
    course: null,
    lastSimulatedAt: AT,
    vipUntil: null,
    waitingBuilds: [],
    waitingTrips: [],
    asteroids: new Map(),
    buildings: [],
    inventory: quantityMap([
      ['metals', 1_000],
      ['carbon_materials', 500],
    ]),
    consumptionRemainders: new Map(),
    conditions: [],
    miningOperations: [],
    tradeTrips: [],
    walletCredits: 0,
    transitCredits: 0,
  }

  it('is unchanged by a construction, its completion, an upgrade and their cancels', () => {
    const before = netWorth(holdingsOf(empty)).totalCredits

    const built = buildStationBuilding(
      empty,
      AT,
      {
        id: 'b-storage',
        buildingType: 'storage',
        slotIndex: 1,
        definition: storageDefinition,
      },
      testStationRules,
    )
    expect(built.ok).toBe(true)
    if (!built.ok) return
    expect(netWorth(holdingsOf(built.state)).totalCredits).toBe(before)

    const cancelled = cancelStationConstruction(built.state, AT, 'b-storage', definitions)
    expect(cancelled.ok).toBe(true)
    if (!cancelled.ok) return
    expect(netWorth(holdingsOf(cancelled.state)).totalCredits).toBe(before)

    const idle: StationState = {
      ...built.state,
      buildings: built.state.buildings.map((building) => ({
        ...building,
        level: 1,
        upgrade: null,
      })),
    }
    expect(netWorth(holdingsOf(idle)).totalCredits).toBe(before)
    const upgraded = upgradeStationBuilding(idle, AT, 'b-storage', definitions, testStationRules)
    expect(upgraded.ok).toBe(true)
    if (!upgraded.ok) return
    expect(netWorth(holdingsOf(upgraded.state)).totalCredits).toBe(before)

    const upgradeCancelled = cancelStationConstruction(upgraded.state, AT, 'b-storage', definitions)
    expect(upgradeCancelled.ok).toBe(true)
    if (!upgradeCancelled.ok) return
    expect(netWorth(holdingsOf(upgradeCancelled.state)).totalCredits).toBe(before)
  })
})

describe('stationNetWorthHoldings', () => {
  const station: StationState = {
    id: 'station-1',
    playerId: 'player-1',
    position: { x: 0, y: 0 },
    course: null,
    lastSimulatedAt: 0,
    vipUntil: null,
    waitingBuilds: [],
    waitingTrips: [],
    asteroids: new Map(),
    buildings: [
      {
        id: 'b-storage',
        buildingType: 'storage',
        slotIndex: 1,
        level: 2,
        upgrade: { startedAt: 0, finishAt: 60_000 },
        job: null,
      },
    ],
    inventory: quantityMap([
      ['metals', 7],
      ['water', 0],
    ]),
    consumptionRemainders: new Map(),
    conditions: [],
    miningOperations: [],
    tradeTrips: [
      tradeTrip({ id: 'out', launchedAt: 0, legMs: 1_000 }),
      tradeTrip({ id: 'back', launchedAt: 0, legMs: 1_000, phase: 'returning' }),
      tradeTrip({ id: 'home', launchedAt: 0, legMs: 1_000, phase: 'completed' }),
      deliveryTrip({ id: 'cycler', launchedAt: 0, outMs: 1_000, backMs: 2_000 }),
    ],
    walletCredits: 900,
    transitCredits: 40,
  }

  it('reads the balances, the inventory, the buildings and the goods bought on freighters', () => {
    expect(stationNetWorthHoldings(station)).toEqual({
      walletCredits: 900,
      transitCredits: 40,
      inventory: { metals: 7, water: 0 },
      // 200 water bought on each of the two trips that are not home; the completed trip's goods
      // are in the inventory, and sale and delivery lines are not goods on a freighter.
      freighterCargo: { water: 400 },
      buildings: [{ buildingType: 'storage', level: 2, status: 'upgrading' }],
      waitingBuilds: [],
    })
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

  it('gives the same result whatever the input order', async () => {
    const standing = fc.record({
      playerId: fc.string({ minLength: 1, maxLength: 4 }),
      totalCredits: fc.integer({ min: 0, max: 20 }),
    })
    const unique = fc.uniqueArray(standing, { selector: (one) => one.playerId, maxLength: 30 })
    await fc.assert(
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
