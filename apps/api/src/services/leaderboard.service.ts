import type { NetWorthLeaderboardResponse } from '@beltwork/contracts'
import { readNetWorthLeaderboard } from '../application/leaderboard/net-worth-leaderboard.js'
import { DrizzleNetWorthBoard } from '../infra/net-worth-board.js'
import type { AppServices } from '../types/api.js'

interface NetWorthLeaderboard {
  readForPlayer(playerId: string): Promise<NetWorthLeaderboardResponse>
}

/** It keeps no cache: each request reads through the board's indexes (ADR-0012, section 5). */
export function createNetWorthLeaderboard(
  services: Pick<AppServices, 'db' | 'clock'>,
): NetWorthLeaderboard {
  const board = new DrizzleNetWorthBoard(services.db)
  return {
    readForPlayer: (playerId) =>
      readNetWorthLeaderboard(board, playerId, services.clock.now().getTime()),
  }
}
