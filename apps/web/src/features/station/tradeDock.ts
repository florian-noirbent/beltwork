import type { BuildingRow } from '../../types/app'

/**
 * The building type id of the Trade Dock in `buildings.json` (decision D22): the station building
 * a station needs to trade with the hubs, which provides the freighters and sets the commission.
 */
export const TRADE_DOCK_BUILDING_TYPE = 'trade_dock'

/**
 * Whether the station has a built Trade Dock: one at level 1 or more, upgrading or not. A Trade
 * Dock under construction is at level 0 and does not trade yet, as the API counts it
 * (`stationTradeDockLevel` of `@beltwork/domain`).
 *
 * @param buildings The station's buildings.
 * @returns `true` when the station can trade.
 */
export function hasBuiltTradeDock(
  buildings: readonly Pick<BuildingRow, 'type' | 'level'>[],
): boolean {
  return buildings.some(
    (building) => building.type === TRADE_DOCK_BUILDING_TYPE && building.level >= 1,
  )
}

/**
 * The level of the station's Trade Dock, zero without a built one, as the API counts it
 * (`stationTradeDockLevel` of `@beltwork/domain`): a Trade Dock under construction is at level 0.
 *
 * @param buildings The station's buildings.
 * @returns The highest level of a Trade Dock, or zero.
 */
export function tradeDockLevelOf(
  buildings: readonly Pick<BuildingRow, 'type' | 'level'>[],
): number {
  return buildings
    .filter((building) => building.type === TRADE_DOCK_BUILDING_TYPE)
    .reduce((level, building) => Math.max(level, building.level), 0)
}
