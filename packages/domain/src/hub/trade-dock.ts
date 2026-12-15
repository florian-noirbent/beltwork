import type {
  DeepReadonly,
  GameCatalog,
  LevelScaling,
  SteppedLevelScaling,
} from '@beltwork/game-config'
import { evaluateStat, findLevelScaling } from '../buildings/level-scaling.js'
import { DomainError } from '../errors.js'
import { findBuiltStationBuilding, type StationState } from '../station/state.js'

/** The freighter of the Trade Dock (`operational_rules.freighter` of `buildings.json`). */
export interface Freighter {
  /** Units one leg of a trip carries at most: the goods sold out, the goods bought back. */
  readonly cargoUnits: number
  /** Speed in map units per minute, for `travelDurationMs`. */
  readonly moveSpeedUnitsPerMin: number
}

/**
 * The trade rules of the station building that trades, the Trade Dock (ADR-0009, section 7), in the
 * shape the domain reads them. {@link tradeDockRulesFromCatalog} builds them from the catalog.
 */
export interface TradeDockRules {
  /** Building id of the Trade Dock: the building with `operational_rules.freighter`. */
  readonly buildingType: string
  /** Its freighter, the same at every level. */
  readonly freighter: Freighter
  /** Its `level_scaling` entry of `freighter_slot_stat` (`hubs.json`), in the stepped form. */
  readonly freighterSlots: DeepReadonly<SteppedLevelScaling>
  /** Its `level_scaling` entry of `commission_rate_stat` (`hubs.json`). */
  readonly commissionRate: DeepReadonly<LevelScaling>
  /** `min_commission_rate` of `hubs.json`: the floor under the commission rate, in `[0, 1)`. */
  readonly minCommissionRate: number
}

/** What a Trade Dock gives at one level. */
export interface TradeDockLevelStats {
  /** Freighters the station can have in flight at once, a whole number of at least 1. */
  readonly maxActiveFreighters: number
  /** The freighter of the dock. */
  readonly freighter: Freighter
  /**
   * The commission rate of a sale at this level, the floor applied: {@link saleCommissionRate}.
   */
  readonly commissionRate: number
}

/** The parts of the catalog that {@link tradeDockRulesFromCatalog} reads. */
export type TradeDockRulesCatalog = {
  readonly config: Pick<GameCatalog['config'], 'buildings' | 'hubs'>
}

/**
 * Reads the Trade Dock rules from the catalog: the building with `operational_rules.freighter`, its
 * freighter, its `level_scaling` entries of the two stats that `hubs.json` names
 * (`freighter_slot_stat` and `commission_rate_stat`), and `min_commission_rate`.
 *
 * @example
 * // At API boot, next to the catalog:
 * const tradeDock = tradeDockRulesFromCatalog(catalog)
 * // tradeDock.buildingType === 'trade_dock', tradeDock.freighter.cargoUnits === 500
 *
 * @param catalog The validated catalog (`loadGameCatalog`), or any value with its `config`.
 * @returns The Trade Dock rules.
 * @throws Error when no building has a freighter, or the Trade Dock lacks a stat or scales its
 *   freighters in a form other than the stepped one. The config checks `trade-dock-defined` and
 *   `trade-dock-scales-its-stats` refuse such a config at boot, so this is a bug.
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
 * The level of a station's Trade Dock, for the checks of a trip: zero when the station has none or
 * its dock is still under construction. A dock that is being upgraded trades at its current level.
 *
 * @param station A station.
 * @param rules The Trade Dock rules.
 * @returns A whole number of at least zero. Zero means the station cannot trade, and a delivery
 *   gate (`deliveryAllowed`) reads it as "no Trade Dock".
 */
export function stationTradeDockLevel(station: StationState, rules: TradeDockRules): number {
  return findBuiltStationBuilding(station, rules.buildingType)?.level ?? 0
}

/**
 * Number of freighters a Trade Dock can have in flight at once, at a level: the stepped
 * `freighter_slot_stat`. It never decreases when the level grows.
 *
 * @param rules The Trade Dock rules.
 * @param level Trade Dock level, a whole number of at least 1.
 * @returns A whole number.
 * @throws DomainError `invalid_level` when `level` is not a whole number of at least 1.
 */
export function maxActiveFreighters(rules: TradeDockRules, level: number): number {
  return evaluateStat(rules.freighterSlots, level)
}

/**
 * The commission rate of a sale from a station whose Trade Dock is at `level` (ADR-0009, section 7):
 * the larger of the level's `commission_rate` and the floor `min_commission_rate`. A purchase pays
 * no commission, so this rate applies to sale lines only (`quoteTrip`).
 *
 * @example
 * // A level rate of 0.06 and no floor: 0.06. A floor of 0.08: 0.08.
 * saleCommissionRate(rules, 1)
 *
 * @param rules The Trade Dock rules.
 * @param level Trade Dock level, a whole number of at least 1.
 * @returns A fraction in `[0, 1)`, the rate `quoteTrip` takes.
 * @throws DomainError `invalid_level` when `level` is not a whole number of at least 1, and
 *   `invalid_trade_input` when the rate is not in `[0, 1)`, which the config checks rule out.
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

/**
 * What a Trade Dock gives at a level: its freighters, how many can fly at once, and the commission
 * rate of a sale with the floor applied.
 *
 * @param rules The Trade Dock rules.
 * @param level Trade Dock level, a whole number of at least 1.
 * @returns The stats of that level.
 * @throws DomainError `invalid_level` when `level` is not a whole number of at least 1, and
 *   `invalid_trade_input` as {@link saleCommissionRate} does.
 */
export function tradeDockLevelStats(rules: TradeDockRules, level: number): TradeDockLevelStats {
  return {
    maxActiveFreighters: maxActiveFreighters(rules, level),
    freighter: rules.freighter,
    commissionRate: saleCommissionRate(rules, level),
  }
}
