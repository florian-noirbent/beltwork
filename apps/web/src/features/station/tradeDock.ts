import type { BuildingRow } from '../../types/app'

/** The building type id in `buildings.json`. */
export const TRADE_DOCK_BUILDING_TYPE = 'trade_dock'

/** A Trade Dock under construction is at level 0 and does not trade yet. */
export function hasBuiltTradeDock(
  buildings: readonly Pick<BuildingRow, 'type' | 'level'>[],
): boolean {
  return buildings.some(
    (building) => building.type === TRADE_DOCK_BUILDING_TYPE && building.level >= 1,
  )
}

/** Zero without a built one, as the API counts it. */
export function tradeDockLevelOf(
  buildings: readonly Pick<BuildingRow, 'type' | 'level'>[],
): number {
  return buildings
    .filter((building) => building.type === TRADE_DOCK_BUILDING_TYPE)
    .reduce((level, building) => Math.max(level, building.level), 0)
}
