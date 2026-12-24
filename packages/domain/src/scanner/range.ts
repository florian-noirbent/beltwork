import type { DeepReadonly, GameCatalog, LevelScaling } from '@beltwork/game-config'
import { evaluateStat, findLevelScaling } from '../buildings/level-scaling.js'
import { distanceUnits, type Point } from '../geometry/point.js'
import type { StationBuildingState } from '../station/state.js'

export interface ScannerRules {
  readonly rangeScaling: ReadonlyMap<string, DeepReadonly<LevelScaling>>
}

export type ScannerRulesCatalog = {
  readonly config: Pick<GameCatalog['config'], 'asteroids' | 'buildings'>
}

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

/** The range at the level each scanner has, the largest when there are several. */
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
 * The belt top-up places a station's guaranteed asteroid within this range, so any first scanner
 * reaches it.
 */
export function levelOneScanRangeUnits(rules: ScannerRules): number | null {
  let range: number | null = null
  for (const scaling of rules.rangeScaling.values()) {
    const levelOne = evaluateStat(scaling, 1)
    range = range === null ? levelOne : Math.min(range, levelOne)
  }
  return range
}

export interface ScanArea {
  readonly center: Point
  readonly rangeUnits: number
}

export function isInScanArea(area: ScanArea, position: Point): boolean {
  return distanceUnits(area.center, position) <= area.rangeUnits
}

type ScanRefusal = { readonly code: 'scanner_required' } | { readonly code: 'out_of_range' }

/** The scanner is checked first, so a station without one is told to build it. */
export function scanRefusal(area: ScanArea | null, asteroidPosition: Point): ScanRefusal | null {
  if (area === null) {
    return { code: 'scanner_required' }
  }
  if (!isInScanArea(area, asteroidPosition)) {
    return { code: 'out_of_range' }
  }
  return null
}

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
