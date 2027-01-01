export const LEADERBOARD_PATH = '/leaderboard'

/** Names the station whose owner the leaderboard shows, wherever they stand. */
export const LEADERBOARD_STATION_PARAM = 'station'

/** Selects what the page ranks: the scores without it. */
export const LEADERBOARD_VIEW_PARAM = 'view'

/** The value of `LEADERBOARD_VIEW_PARAM` that shows who filled the contracts of a week. */
export const CONTRACTS_VIEW = 'contracts'

/** Names a past week of the contracts view by a UTC date of it. */
export const LEADERBOARD_WEEK_PARAM = 'week'

export function leaderboardStationPath(stationId: string): string {
  return `${LEADERBOARD_PATH}?${new URLSearchParams({ [LEADERBOARD_STATION_PARAM]: stationId }).toString()}`
}

/** Opens the boards of this week's contracts. */
export const CONTRACT_BOARDS_PATH = `${LEADERBOARD_PATH}?${LEADERBOARD_VIEW_PARAM}=${CONTRACTS_VIEW}`
