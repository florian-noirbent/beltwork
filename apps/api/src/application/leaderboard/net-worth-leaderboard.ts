import {
  NET_WORTH_LEADERBOARD_TOP_SIZE,
  type NetWorthLeaderboardResponse,
} from '@beltwork/contracts'
import { rankNetWorths } from '@beltwork/domain'
import type { NetWorthBoardReader, StoredNetWorthBoard } from '../ports/station-net-worths.js'

/**
 * A row's rank within the top is its rank on the whole board, since the top is the first rows
 * (ADR-0012).
 */
export async function readNetWorthLeaderboard(
  board: NetWorthBoardReader,
  playerId: string,
  readAt: number,
): Promise<NetWorthLeaderboardResponse> {
  return toNetWorthLeaderboardResponse(
    await board.read(playerId, NET_WORTH_LEADERBOARD_TOP_SIZE),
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
  return {
    computed_at: new Date(readAt).toISOString(),
    player_count: board.playerCount,
    entries: rankNetWorths(board.top).map((entry) => ({
      rank: entry.rank,
      display_name: entry.displayName,
      net_worth_credits: entry.totalCredits,
      is_own: entry.playerId === playerId,
    })),
    own:
      own === null
        ? null
        : {
            rank: own.rank,
            display_name: own.displayName,
            net_worth_credits: own.totalCredits,
            credits: own.credits,
            inventory_credits: own.inventoryCredits,
            freighter_cargo_credits: own.freighterCargoCredits,
            buildings_credits: own.buildingsCredits,
          },
  }
}
