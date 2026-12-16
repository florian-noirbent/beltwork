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
