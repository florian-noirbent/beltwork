import { buildingCapacityCm3 } from '@beltwork/domain'
import type { GameRules } from './rules.js'
import type { Units } from './units.js'

export function unitVolumeCm3(rules: GameRules, resource: string): number {
  return rules.station.storage.volumesCm3.get(resource) ?? 0
}

export function volumeCm3(rules: GameRules, units: Units): number {
  return [...units].reduce(
    (sum, [resource, amount]) => sum + amount * unitVolumeCm3(rules, resource),
    0,
  )
}

/** No plan can hold more than the largest storage. */
export function largestStock(rules: GameRules, resource: string): number {
  const largest = rules.catalog.config.buildings.buildings.map((building) => ({
    buildingType: building.id,
    level: building.max_level,
  }))
  const capacity = largest.reduce(
    (sum, building) => sum + buildingCapacityCm3(building, rules.station.storage),
    0,
  )
  const volume = unitVolumeCm3(rules, resource)
  return volume === 0 ? 0 : Math.floor(capacity / volume)
}
