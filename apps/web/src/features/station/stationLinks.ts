export const STATION_PATH = '/station'

/** Names the type of the building whose panel the station page opens. */
export const STATION_BUILDING_PARAM = 'building'

export function stationBuildingPath(buildingType: string): string {
  return `${STATION_PATH}?${new URLSearchParams({ [STATION_BUILDING_PARAM]: buildingType }).toString()}`
}
