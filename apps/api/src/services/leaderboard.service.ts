import type { NetWorthLeaderboardResponse } from '@beltwork/contracts'
import { readNetWorthLeaderboard } from '../application/leaderboard/net-worth-leaderboard.js'
import { DrizzleNetWorthBoard } from '../infra/net-worth-board.js'
import type { AppServices } from '../types/api.js'

/** The net worth leaderboard of one process. */
export interface NetWorthLeaderboard {
  /**
   * `GET /v1/leaderboard` for one caller, read from the stored rows at the clock time of the call.
   *
   * @param playerId The caller.
   * @returns The response body.
   */
  readForPlayer(playerId: string): Promise<NetWorthLeaderboardResponse>
}

/**
 * Builds the net worth leaderboard (ADR-0012) of one process over the Drizzle read model of
 * `station_net_worth`. It keeps no cache: each request reads the top, its own row and rank, and the
 * number of players through the board's indexes (ADR-0012, section 5).
 *
 * @param services Database and clock.
 * @returns The leaderboard.
 */
export function createNetWorthLeaderboard(
  services: Pick<AppServices, 'db' | 'clock'>,
): NetWorthLeaderboard {
  const board = new DrizzleNetWorthBoard(services.db)
  return {
    readForPlayer: (playerId) =>
      readNetWorthLeaderboard(board, playerId, services.clock.now().getTime()),
  }
}
