import type { BuildingDefinition, LevelScaling } from '@beltwork/game-config'
import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { expectDomainError } from '../test-support/expect-domain-error.js'
import type { StationBuildingState, StationState } from '../station/state.js'
import {
  maxActiveFreighters,
  saleCommissionRate,
  stationTradeDockLevel,
  tradeDockLevelStats,
  tradeDockRulesFromCatalog,
  type TradeDockRules,
  type TradeDockRulesCatalog,
} from './trade-dock.js'

/**
 * Fixed Trade Dock rules, so that these tests do not change with `gameconfig/`. The repository's
 * values are checked by `apps/api/src/game-config-trade-dock.test.ts`.
 */
const RULES: TradeDockRules = {
  buildingType: 'trade_dock',
  freighter: { cargoUnits: 500, moveSpeedUnitsPerMin: 300 },
  freighterSlots: {
    stat: 'max_active_freighters',
    base: 1,
    per_level_add_every_n_levels: 2,
    add_value: 1,
  },
  commissionRate: { stat: 'commission_rate', base: 0.06, per_level_add: -0.004 },
  minCommissionRate: 0,
}

const LEVELS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]

/** A Trade Dock definition of `buildings.json`, with the stats of {@link RULES}. */
function tradeDockDefinition(levelScaling: LevelScaling[]): BuildingDefinition {
  return {
    id: 'trade_dock',
    name: 'Trade Dock',
    icon: 'bld_trade_dock',
    icon_visual_description: 'a freight ring.',
    description: 'Sends freighters to the hubs.',
    max_level: 10,
    unlock_prereqs: { buildings_required: [] },
    base_build_cost: { metals: 60 },
    base_build_time_sec: 150,
    upgrade_curve: { cost_multiplier_per_level: 1.6, time_multiplier_per_level: 1.45 },
    power_rules: { idle_kw: 3 },
    heat_rules: { idle_hps: 0.2 },
    operational_rules: { freighter: { cargo_units: 500, move_speed_units_per_min: 300 } },
    level_scaling: levelScaling,
    enabled: true,
  }
}

/** A catalog with one storage building and the given Trade Dock, and a commission floor. */
function catalogWith(
  dock: BuildingDefinition | null,
  minCommissionRate = 0.02,
): TradeDockRulesCatalog {
  const storage: BuildingDefinition = {
    ...tradeDockDefinition([]),
    id: 'storage',
    icon: 'bld_storage',
    operational_rules: undefined,
  }
  return {
    config: {
      buildings: {
        defaults: {
          max_level: 10,
          upgrade_cost_multiplier_per_level: 1.6,
          upgrade_time_multiplier_per_level: 1.45,
        },
        station_constraints: {
          storage_capacity_stat: 'inventory_capacity_m3',
          power_generation_stat: 'power_generation_kw',
          heat_dissipation_stat: 'heat_dissipation_hps',
          launch_power_check: true,
          efficiency_floor: 0.25,
          factory_gate_stat: 'max_factory_level_gate',
        },
        buildings: dock === null ? [storage] : [storage, dock],
        icon_master_prompt: 'an icon.',
        icon_output_background: 'opaque',
      },
      hubs: {
        defaults: { elasticity: 1, spread: 0.1 },
        min_commission_rate: minCommissionRate,
        default_price_tolerance_permille: 10,
        market_guards: { max_trade_ratio: 0.2, max_player_buy_ratio: 0.5, buy_window_hours: 24 },
        freighter_slot_stat: 'max_active_freighters',
        commission_rate_stat: 'commission_rate',
        hubs: [],
      },
    },
  }
}

describe('tradeDockRulesFromCatalog', () => {
  it('reads the building with a freighter, its two stats and the floor', () => {
    const dock = tradeDockDefinition([RULES.freighterSlots, RULES.commissionRate])

    expect(tradeDockRulesFromCatalog(catalogWith(dock))).toEqual({
      ...RULES,
      minCommissionRate: 0.02,
    })
  })

  it('throws when no building has a freighter', () => {
    expect(() => tradeDockRulesFromCatalog(catalogWith(null))).toThrow(
      'no building has operational_rules.freighter',
    )
  })

  it('throws when the dock lacks a stat or scales its freighters in another form', () => {
    expect(() =>
      tradeDockRulesFromCatalog(catalogWith(tradeDockDefinition([RULES.commissionRate]))),
    ).toThrow('does not scale max_active_freighters in the stepped form')
    expect(() =>
      tradeDockRulesFromCatalog(
        catalogWith(
          tradeDockDefinition([
            { stat: 'max_active_freighters', base: 1, per_level_add: 1 },
            RULES.commissionRate,
          ]),
        ),
      ),
    ).toThrow('does not scale max_active_freighters in the stepped form')
    expect(() =>
      tradeDockRulesFromCatalog(catalogWith(tradeDockDefinition([RULES.freighterSlots]))),
    ).toThrow('does not scale commission_rate')
  })
})

describe('Trade Dock stats by level', () => {
  it('gives one more freighter every two levels above level 1', () => {
    expect(LEVELS.map((level) => maxActiveFreighters(RULES, level))).toEqual([
      1, 1, 2, 2, 3, 3, 4, 4, 5, 5,
    ])
  })

  it('lowers the commission by 0.004 a level with no floor', () => {
    const rates = LEVELS.map((level) => saleCommissionRate(RULES, level))
    const expected = [0.06, 0.056, 0.052, 0.048, 0.044, 0.04, 0.036, 0.032, 0.028, 0.024]
    rates.forEach((rate, index) => expect(rate).toBeCloseTo(expected[index] ?? NaN, 12))
  })

  it('never takes less than the floor: the larger of the level rate and min_commission_rate', () => {
    const rules = { ...RULES, minCommissionRate: 0.04 }
    const rates = LEVELS.map((level) => saleCommissionRate(rules, level))
    const expected = [0.06, 0.056, 0.052, 0.048, 0.044, 0.04, 0.04, 0.04, 0.04, 0.04]
    rates.forEach((rate, index) => expect(rate).toBeCloseTo(expected[index] ?? NaN, 12))
    expect(saleCommissionRate({ ...RULES, minCommissionRate: 0.5 }, 1)).toBe(0.5)
  })

  it('gives every stat of a level at once', () => {
    expect(tradeDockLevelStats({ ...RULES, minCommissionRate: 0.05 }, 3)).toEqual({
      maxActiveFreighters: 2,
      freighter: { cargoUnits: 500, moveSpeedUnitsPerMin: 300 },
      commissionRate: 0.052,
    })
  })

  it('never raises the commission or lowers the freighters with the level, and keeps the floor', () => {
    fc.assert(
      fc.property(
        fc.double({ min: 0, max: 0.5, noNaN: true }),
        fc.double({ min: -0.05, max: 0, noNaN: true }),
        fc.double({ min: 0, max: 0.999, noNaN: true }),
        fc.integer({ min: 1, max: 9 }),
        (base, perLevelAdd, floor, level) => {
          const rules: TradeDockRules = {
            ...RULES,
            commissionRate: { stat: 'commission_rate', base, per_level_add: perLevelAdd },
            minCommissionRate: floor,
          }
          // The config keeps the level rate at least zero; below it the floor still applies.
          const lower = saleCommissionRate(rules, level)
          const higher = saleCommissionRate(rules, level + 1)
          expect(higher).toBeLessThanOrEqual(lower)
          expect(higher).toBeGreaterThanOrEqual(floor)
          expect(maxActiveFreighters(rules, level + 1)).toBeGreaterThanOrEqual(
            maxActiveFreighters(rules, level),
          )
        },
      ),
    )
  })

  it('refuses a level below 1, which a station without a Trade Dock has', () => {
    expectDomainError(() => maxActiveFreighters(RULES, 0), 'invalid_level')
    expectDomainError(() => saleCommissionRate(RULES, 1.5), 'invalid_level')
    expectDomainError(() => tradeDockLevelStats(RULES, -1), 'invalid_level')
  })

  it('refuses a rate outside [0, 1), which the config checks rule out', () => {
    expectDomainError(
      () =>
        saleCommissionRate(
          { ...RULES, commissionRate: { stat: 'commission_rate', base: 1, per_level_add: 0 } },
          1,
        ),
      'invalid_trade_input',
    )
    expectDomainError(
      () => saleCommissionRate({ ...RULES, minCommissionRate: Number.NaN }, 1),
      'invalid_trade_input',
    )
  })
})

describe('stationTradeDockLevel', () => {
  const station = (buildings: StationBuildingState[]): StationState => ({
    id: 'station',
    playerId: 'player',
    position: { x: 0, y: 0 },
    lastSimulatedAt: 0,
    buildings,
    inventory: new Map(),
    tradeTrips: [],
    walletCredits: 0,
    transitCredits: 0,
    consumptionRemainders: new Map(),
    conditions: [],
    miningOperations: [],
  })
  const dock = (level: number, upgrading: boolean): StationBuildingState => ({
    id: 'dock',
    buildingType: 'trade_dock',
    slotIndex: 5,
    level,
    upgrade: upgrading ? { startedAt: 0, finishAt: 60_000 } : null,
    job: null,
  })

  it('is zero without a Trade Dock and while the dock is under construction', () => {
    expect(stationTradeDockLevel(station([]), RULES)).toBe(0)
    expect(stationTradeDockLevel(station([dock(0, true)]), RULES)).toBe(0)
  })

  it('is the current level of a built dock, also while it is upgraded', () => {
    expect(stationTradeDockLevel(station([dock(1, false)]), RULES)).toBe(1)
    expect(stationTradeDockLevel(station([dock(3, true)]), RULES)).toBe(3)
  })
})
