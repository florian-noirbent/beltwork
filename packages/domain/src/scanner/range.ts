import type { DeepReadonly, GameCatalog, LevelScaling } from '@beltwork/game-config'
import { evaluateStat, findLevelScaling } from '../buildings/level-scaling.js'
import { distanceUnits, type Point } from '../geometry/point.js'
import type { StationBuildingState } from '../station/state.js'

/**
 * The scanner rules (decision D18, roadmap item `P5-03`). A player scans an asteroid from their
 * station, and only with a built scanner: a building that scales the stat that `asteroids.json`
 * `scan_rules.scan_range_stat` names (`scan_range_units`, on the Scanner and Survey building).
 * The station's scan range is that stat at the scanner's level, in map units, measured from the
 * station's position with `distanceUnits`; an asteroid at exactly the range is in range. A launch
 * needs a scan of its asteroid (`launchMiningOperation`), so the range also decides which
 * asteroids a station can mine first.
 *
 * The config may give the stat to several building types. A station's range is then the largest
 * range of its built ones: ranges do not add up.
 */

/** The scanner rules of the config. */
export interface ScannerRules {
  /** The `level_scaling` entry of the range stat, by building type: every scanner building type. */
  readonly rangeScaling: ReadonlyMap<string, DeepReadonly<LevelScaling>>
}

/** The part of the catalog that {@link scannerRulesFromCatalog} reads. */
export type ScannerRulesCatalog = {
  readonly config: Pick<GameCatalog['config'], 'asteroids' | 'buildings'>
}

/**
 * Builds the scanner rules from the validated catalog: the `level_scaling` entry of every building
 * that scales the stat that `asteroids.json` `scan_rules.scan_range_stat` names.
 *
 * @param catalog The validated catalog, or any value with its `config`.
 * @returns The scanner rules.
 */
export function scannerRulesFromCatalog(catalog: ScannerRulesCatalog): ScannerRules {
  const stat = catalog.config.asteroids.scan_rules.scan_range_stat
  const rangeScaling = new Map<string, DeepReadonly<LevelScaling>>()
  for (const building of catalog.config.buildings.buildings) {
    const scaling = findLevelScaling(building.level_scaling, stat)
    if (scaling !== undefined) {
      rangeScaling.set(building.id, scaling)
    }
  }
  return { rangeScaling }
}

/**
 * The scan range of a station: the range stat of its built scanner buildings at their level, the
 * largest when there are several. A building under construction (level 0) does not scan. A
 * scanner that is being upgraded scans at the level it has.
 *
 * @example
 * // A Scanner and Survey at level 3, with a range of 1200 + 300 per level:
 * scanRangeUnits([{ buildingType: 'scanner_survey', level: 3 }], rules) // 1800
 *
 * @param buildings The station's buildings, or any value with their types and levels.
 * @param rules The scanner rules.
 * @returns The range in map units, or `null` when the station has no built scanner.
 */
export function scanRangeUnits(
  buildings: readonly Pick<StationBuildingState, 'buildingType' | 'level'>[],
  rules: ScannerRules,
): number | null {
  let range: number | null = null
  for (const building of buildings) {
    const scaling = rules.rangeScaling.get(building.buildingType)
    if (scaling !== undefined && building.level >= 1) {
      range = Math.max(range ?? 0, evaluateStat(scaling, building.level))
    }
  }
  return range
}

/**
 * The scan range that every scanner reaches from its first level: the smallest range at level 1
 * among the building types that scale the range stat. The belt top-up uses it for the station scan
 * guarantee (roadmap item `P5-04`), so that an asteroid it places for a station is in range of the
 * station's scanner at level 1, whichever scanner type it builds.
 *
 * @param rules The scanner rules.
 * @returns The range in map units, or `null` when no building type scans.
 */
export function levelOneScanRangeUnits(rules: ScannerRules): number | null {
  let range: number | null = null
  for (const scaling of rules.rangeScaling.values()) {
    const levelOne = evaluateStat(scaling, 1)
    range = range === null ? levelOne : Math.min(range, levelOne)
  }
  return range
}

/** Where a station can scan: a disk around its position. */
export interface ScanArea {
  /** The station's position, the centre of the disk. */
  readonly center: Point
  /** The scan range in map units (`scanRangeUnits`), the radius of the disk. */
  readonly rangeUnits: number
}

/**
 * Whether a position lies within a scan area, its edge included.
 *
 * @param area The scan area.
 * @param position A position, such as an asteroid's.
 * @returns `true` when the distance from the centre is at most the range.
 */
export function isInScanArea(area: ScanArea, position: Point): boolean {
  return distanceUnits(area.center, position) <= area.rangeUnits
}

/** Why a scan is refused. */
export type ScanRefusal =
  /** The station has no built scanner. */
  | { readonly code: 'scanner_required' }
  /** The asteroid lies beyond the station's scan range. */
  | { readonly code: 'out_of_range' }

/**
 * Decides whether a station may scan an asteroid. The scanner is checked first, so a station
 * without one is told to build it, wherever the asteroid lies.
 *
 * @param area The station's scan area, or `null` when it has no built scanner (`scanRangeUnits`).
 * @param asteroidPosition The asteroid's position.
 * @returns The refusal, or `null` when the scan may run.
 */
export function scanRefusal(area: ScanArea | null, asteroidPosition: Point): ScanRefusal | null {
  if (area === null) {
    return { code: 'scanner_required' }
  }
  if (!isInScanArea(area, asteroidPosition)) {
    return { code: 'out_of_range' }
  }
  return null
}

/**
 * The scan area of a station.
 *
 * @param station The station's position and buildings.
 * @param rules The scanner rules.
 * @returns The disk the station scans, or `null` when it has no built scanner.
 */
export function stationScanArea(
  station: {
    readonly position: Point
    readonly buildings: readonly Pick<StationBuildingState, 'buildingType' | 'level'>[]
  },
  rules: ScannerRules,
): ScanArea | null {
  const rangeUnits = scanRangeUnits(station.buildings, rules)
  return rangeUnits === null ? null : { center: station.position, rangeUnits }
}
