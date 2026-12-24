import type {
  DeepReadonly,
  GameCatalog,
  LevelScaling,
  SteppedLevelScaling,
} from '@beltwork/game-config'
import { evaluateStat, findLevelScaling } from '../buildings/level-scaling.js'
import { DomainError } from '../errors.js'
import { findBuiltStationBuilding, type StationState } from '../station/state.js'

export interface Freighter {
  /** For one leg of a trip. */
  readonly cargoUnits: number
  readonly moveSpeedUnitsPerMin: number
}

/** In the shape the domain reads them (ADR-0009, section 7). */
export interface TradeDockRules {
  readonly buildingType: string
  readonly freighter: Freighter
  /** In the stepped form. */
  readonly freighterSlots: DeepReadonly<SteppedLevelScaling>
  readonly commissionRate: DeepReadonly<LevelScaling>
  /** The floor under the commission rate. */
  readonly minCommissionRate: number
}

interface TradeDockLevelStats {
  readonly maxActiveFreighters: number
  readonly freighter: Freighter
  /** With the floor applied. */
  readonly commissionRate: number
}

export type TradeDockRulesCatalog = {
  readonly config: Pick<GameCatalog['config'], 'buildings' | 'hubs'>
}

/**
 * The config checks `trade-dock-defined` and `trade-dock-scales-its-stats` guarantee what this
 * reads.
 */
export function tradeDockRulesFromCatalog(catalog: TradeDockRulesCatalog): TradeDockRules {
  const { buildings } = catalog.config.buildings
  const hubs = catalog.config.hubs
  const dock = buildings.find((building) => building.operational_rules?.freighter !== undefined)
  const freighter = dock?.operational_rules?.freighter
  if (dock === undefined || freighter === undefined) {
    throw new Error('no building has operational_rules.freighter, so the config has no Trade Dock')
  }
  const freighterSlots = findLevelScaling(dock.level_scaling, hubs.freighter_slot_stat)
  if (freighterSlots === undefined || !('per_level_add_every_n_levels' in freighterSlots)) {
    throw new Error(
      `the Trade Dock ${dock.id} does not scale ${hubs.freighter_slot_stat} in the stepped form`,
    )
  }
  const commissionRate = findLevelScaling(dock.level_scaling, hubs.commission_rate_stat)
  if (commissionRate === undefined) {
    throw new Error(`the Trade Dock ${dock.id} does not scale ${hubs.commission_rate_stat}`)
  }
  return {
    buildingType: dock.id,
    freighter: {
      cargoUnits: freighter.cargo_units,
      moveSpeedUnitsPerMin: freighter.move_speed_units_per_min,
    },
    freighterSlots,
    commissionRate,
    minCommissionRate: hubs.min_commission_rate,
  }
}

/**
 * Zero without a dock or while it is under construction. A dock being upgraded trades at its
 * current level.
 */
export function stationTradeDockLevel(station: StationState, rules: TradeDockRules): number {
  return findBuiltStationBuilding(station, rules.buildingType)?.level ?? 0
}

export function maxActiveFreighters(rules: TradeDockRules, level: number): number {
  return evaluateStat(rules.freighterSlots, level)
}

/**
 * The larger of the level's rate and the floor (ADR-0009, section 7). A purchase pays no
 * commission.
 */
export function saleCommissionRate(rules: TradeDockRules, level: number): number {
  const rate = Math.max(evaluateStat(rules.commissionRate, level), rules.minCommissionRate)
  if (!Number.isFinite(rate) || rate < 0 || rate >= 1) {
    throw new DomainError(
      'invalid_trade_input',
      `the commission rate at Trade Dock level ${level} must be in [0, 1), got ${String(rate)}`,
    )
  }
  return rate
}

export function tradeDockLevelStats(rules: TradeDockRules, level: number): TradeDockLevelStats {
  return {
    maxActiveFreighters: maxActiveFreighters(rules, level),
    freighter: rules.freighter,
    commissionRate: saleCommissionRate(rules, level),
  }
}
