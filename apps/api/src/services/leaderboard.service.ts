import type { NetWorthLeaderboardResponse } from '@beltwork/contracts'
import { createExpiringValue } from '../application/leaderboard/expiring-value.js'
import {
  computeNetWorthBoard,
  netWorthValuationFromCatalog,
  toNetWorthLeaderboardResponse,
} from '../application/leaderboard/net-worth-leaderboard.js'
import { DrizzleNetWorthHoldings } from '../infra/net-worth-holdings.js'
import type { AppServices } from '../types/api.js'

/** The net worth leaderboard of one process, with its cache. */
export interface NetWorthLeaderboard {
  /**
   * `GET /v1/leaderboard` for one caller: the board kept in the cache, computed again once it is
   * `LEADERBOARD_CACHE_SECONDS` old.
   *
   * @param playerId The caller.
   * @returns The response body.
   */
  readForPlayer(playerId: string): Promise<NetWorthLeaderboardResponse>
}

/**
 * Builds the net worth leaderboard (ADR-0012) of one process: the valuation from the game config,
 * computed once, the Drizzle read model, and a cache of the whole board
 * (`createExpiringValue`) that keeps it `LEADERBOARD_CACHE_SECONDS` by the injected clock. Every
 * caller in that time reads the same board, and only the selection of the caller's row is done per
 * request. The board reads every station as stored and settles none (ADR-0012, section 4).
 *
 * @param services Database, game config, clock and the cache time of the environment.
 * @returns The leaderboard. Its cache lives as long as the returned object.
 */
export function createNetWorthLeaderboard(
  services: Pick<AppServices, 'db' | 'catalog' | 'clock' | 'env'>,
): NetWorthLeaderboard {
  const deps = {
    holdings: new DrizzleNetWorthHoldings(services.db),
    valuation: netWorthValuationFromCatalog(services.catalog),
  }
  const now = () => services.clock.now().getTime()
  const board = createExpiringValue({
    load: () => computeNetWorthBoard(deps, now()),
    ttlMs: services.env.LEADERBOARD_CACHE_SECONDS * 1000,
    now,
  })
  return {
    readForPlayer: async (playerId) => toNetWorthLeaderboardResponse(await board(), playerId),
  }
}
