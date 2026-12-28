export const LEADERBOARD_PATH = '/leaderboard'

/** Names the station whose owner the leaderboard shows, wherever they stand. */
export const LEADERBOARD_STATION_PARAM = 'station'

export function leaderboardStationPath(stationId: string): string {
  return `${LEADERBOARD_PATH}?${new URLSearchParams({ [LEADERBOARD_STATION_PARAM]: stationId }).toString()}`
}
