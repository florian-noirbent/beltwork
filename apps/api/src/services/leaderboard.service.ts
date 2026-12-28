import type { NetWorthLeaderboardResponse } from '@beltwork/contracts'
import { readNetWorthLeaderboard } from '../application/leaderboard/net-worth-leaderboard.js'
import { DrizzleNetWorthBoard } from '../infra/net-worth-board.js'
import { mapRules } from '../map/config.js'
import type { AppServices } from '../types/api.js'

interface NetWorthLeaderboard {
  readForPlayer(
    playerId: string,
    focusStationId: string | null,
  ): Promise<NetWorthLeaderboardResponse>
}

/** It keeps no cache: each request reads through the board's indexes (ADR-0012, section 5). */
export function createNetWorthLeaderboard(
  services: Pick<AppServices, 'db' | 'clock' | 'catalog'>,
): NetWorthLeaderboard {
  const board = new DrizzleNetWorthBoard(services.db, mapRules(services.catalog))
  return {
    readForPlayer: (playerId, focusStationId) =>
      readNetWorthLeaderboard(board, { playerId, focusStationId }, services.clock.now().getTime()),
  }
}
