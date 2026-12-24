import { apiRoutes, type NetWorthLeaderboardResponse } from '@beltwork/contracts'
import { callRoute } from '../../api/contractClient'

export function fetchLeaderboard(): Promise<NetWorthLeaderboardResponse> {
  return callRoute(apiRoutes.leaderboard.getLeaderboard)
}
