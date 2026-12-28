/** Names the station that the map opens on. */
export const MAP_STATION_PARAM = 'station'

export function mapStationPath(stationId: string): string {
  return `/map?${new URLSearchParams({ [MAP_STATION_PARAM]: stationId }).toString()}`
}
