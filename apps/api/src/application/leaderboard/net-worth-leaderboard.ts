import {
  NET_WORTH_LEADERBOARD_TOP_SIZE,
  type NetWorthLeaderboardEntry,
  type NetWorthLeaderboardResponse,
} from '@beltwork/contracts'
import { rankScores } from '@beltwork/domain'
import type {
  NetWorthBoardReader,
  RankedNetWorthStanding,
  StoredNetWorthBoard,
} from '../ports/station-net-worths.js'

/**
 * A row's rank within the top is its rank on the whole board, since the top is the first rows
 * (ADR-0012).
 */
export async function readNetWorthLeaderboard(
  board: NetWorthBoardReader,
  { playerId, focusStationId }: { playerId: string; focusStationId: string | null },
  readAt: number,
): Promise<NetWorthLeaderboardResponse> {
  return toNetWorthLeaderboardResponse(
    await board.read({
      playerId,
      focusStationId,
      topSize: NET_WORTH_LEADERBOARD_TOP_SIZE,
      at: new Date(readAt),
    }),
    playerId,
    readAt,
  )
}

export function toNetWorthLeaderboardResponse(
  board: StoredNetWorthBoard,
  playerId: string,
  readAt: number,
): NetWorthLeaderboardResponse {
  const own = board.own
  const toEntry = (standing: RankedNetWorthStanding): NetWorthLeaderboardEntry => ({
    rank: standing.rank,
    station_id: standing.stationId,
    display_name: standing.displayName,
    score: standing.score,
    is_own: standing.playerId === playerId,
  })
  return {
    computed_at: new Date(readAt).toISOString(),
    player_count: board.playerCount,
    entries: rankScores(board.top).map(toEntry),
    own:
      own === null
        ? null
        : {
            rank: own.rank,
            station_id: own.stationId,
            display_name: own.displayName,
            score: own.score,
            credits: own.credits,
            inventory_credits: own.inventoryCredits,
            freighter_cargo_credits: own.freighterCargoCredits,
            buildings_credits: own.buildingsCredits,
            reputation: {
              belt: own.beltReputation,
              mars: own.marsReputation,
              moon: own.moonReputation,
            },
            reputation_score: own.reputationScore,
          },
    focus: board.focus === null ? null : toEntry(board.focus),
  }
}
