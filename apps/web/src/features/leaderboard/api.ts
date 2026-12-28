import { apiRoutes, type NetWorthLeaderboardResponse } from '@beltwork/contracts'
import { callRoute } from '../../api/contractClient'

export function fetchLeaderboard(stationId: string | null): Promise<NetWorthLeaderboardResponse> {
  return callRoute(apiRoutes.leaderboard.getLeaderboard, {
    query: stationId === null ? {} : { station: stationId },
  })
}
