import { apiRoutes, type NetWorthLeaderboardResponse } from '@beltwork/contracts'
import { callRoute } from '../../api/contractClient'

/**
 * Loads the net worth leaderboard (`GET /v1/leaderboard`). The response is parsed with the route
 * contract (see `api/contractClient.ts` for the errors this throws).
 *
 * @returns The top of the board and the player's own row.
 */
export function fetchLeaderboard(): Promise<NetWorthLeaderboardResponse> {
  return callRoute(apiRoutes.leaderboard.getLeaderboard)
}
