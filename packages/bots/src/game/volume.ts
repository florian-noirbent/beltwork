import { buildingCapacityCm3 } from '@beltwork/domain'
import type { GameRules } from './rules.js'

/** The volume of one unit of a resource, in whole cubic centimetres. */
export function unitVolumeCm3(rules: GameRules, resource: string): number {
  return rules.station.storage.volumesCm3.get(resource) ?? 0
}

/** The units of a resource that the largest storage holds: no plan can hold more. */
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
