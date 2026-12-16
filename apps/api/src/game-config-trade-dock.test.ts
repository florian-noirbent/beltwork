import {
  constructionCost,
  maxActiveFreighters,
  saleCommissionRate,
  tradeDockLevelStats,
  tradeDockRulesFromCatalog,
  type TradeDockRules,
} from '@beltwork/domain'
import { CREDITS_ID, type GameCatalog } from '@beltwork/game-config'
import { beforeAll, describe, expect, it } from 'vitest'
import { loadApiGameConfig } from './game-config.js'

/**
 * The Trade Dock rules of `@beltwork/domain` (roadmap item `P6-07`) and decision D8 applied to the
 * repository's `gameconfig/`. The domain tests use fixed values; these read the real files, so a
 * config change that breaks a rule of the Trade Dock or puts credits in a building cost fails here.
 */
describe('Trade Dock and building costs on the repository config', () => {
  let catalog: GameCatalog
  let rules: TradeDockRules

  beforeAll(async () => {
    catalog = (await loadApiGameConfig()).catalog
    rules = tradeDockRulesFromCatalog(catalog)
  })

  /** Every level of the Trade Dock, from 1 to its `max_level`. */
  function dockLevels(): number[] {
    const dock = catalog.config.buildings.buildings.find(
      (building) => building.id === rules.buildingType,
    )
    return Array.from({ length: dock?.max_level ?? 0 }, (_, index) => index + 1)
  }

  it('puts no credits in the cost of any building at any level (D8)', () => {
    for (const building of catalog.config.buildings.buildings) {
      for (let level = 1; level <= building.max_level; level += 1) {
        expect(
          Object.keys(constructionCost(building, level)),
          `${building.id} level ${level}`,
        ).not.toContain(CREDITS_ID)
      }
    }
    expect(catalog.config.resources.resources.map((resource) => resource.id)).not.toContain(
      CREDITS_ID,
    )
  })

  it('finds the Trade Dock, which is not part of the pre-built core of a new station (D14)', () => {
    expect(rules.buildingType).toBe('trade_dock')
    expect(rules.freighter).toEqual({ cargoUnits: 500, moveSpeedUnitsPerMin: 300 })
    expect(
      catalog.config.newStation.startup_buildings.map((startup) => startup.building_id),
    ).not.toContain(rules.buildingType)
  })

  it('gives the freighters and the commission of the balancing pass (P7-12) at each level', () => {
    // The floor is three percent, and the dock's own rate reaches it at its highest level.
    expect(rules.minCommissionRate).toBe(0.03)
    expect(dockLevels().map((level) => maxActiveFreighters(rules, level))).toEqual([
      1, 1, 2, 2, 3, 3, 4, 4, 5, 5,
    ])
    const expected = [0.075, 0.07, 0.065, 0.06, 0.055, 0.05, 0.045, 0.04, 0.035, 0.03]
    dockLevels().forEach((level, index) => {
      expect(saleCommissionRate(rules, level), `level ${level}`).toBeCloseTo(
        expected[index] ?? Number.NaN,
        12,
      )
    })
  })

  it.each([0, 0.03, 0.07])(
    'never raises the commission with the level nor takes less than a floor of %s',
    (floor) => {
      const floored = { ...rules, minCommissionRate: floor }
      let previous = Infinity
      for (const level of dockLevels()) {
        const stats = tradeDockLevelStats(floored, level)
        expect(stats.commissionRate, `level ${level}`).toBeLessThanOrEqual(previous)
        expect(stats.commissionRate, `level ${level}`).toBeGreaterThanOrEqual(floor)
        expect(stats.commissionRate, `level ${level}`).toBeLessThan(1)
        expect(stats.maxActiveFreighters, `level ${level}`).toBeGreaterThanOrEqual(1)
        previous = stats.commissionRate
      }
    },
  )
})
