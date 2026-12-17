import {
  NET_WORTH_LEADERBOARD_TOP_SIZE,
  type NetWorthLeaderboardResponse,
} from '@beltwork/contracts'
import { rankNetWorths } from '@beltwork/domain'
import type { NetWorthBoardReader, StoredNetWorthBoard } from '../ports/station-net-worths.js'

/**
 * `GET /v1/leaderboard` for one caller (ADR-0012): reads the stored board (`NetWorthBoardReader`),
 * ranks its top (`rankNetWorths`) and builds the response. The top is the first rows of the board
 * order, so a row's rank within it is its rank on the whole board; the caller's rank comes from the
 * read, one more than the number of larger net worths. It writes nothing.
 *
 * @param board The read model.
 * @param playerId The caller.
 * @param readAt The clock time of the read, in milliseconds since the epoch: `computed_at`.
 * @returns The response body.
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

/**
 * The body of `GET /v1/leaderboard` for one caller: the ranked top rows of the board, with the
 * caller's row marked, and the caller's row with the parts of their net worth, wherever it stands.
 * Other players are shown by display name only.
 *
 * @param board The stored board as read for the caller.
 * @param playerId The caller.
 * @param readAt The clock time of the read, in milliseconds since the epoch.
 * @returns The response body; `own` is `null` when the caller is not on the board.
 */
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
