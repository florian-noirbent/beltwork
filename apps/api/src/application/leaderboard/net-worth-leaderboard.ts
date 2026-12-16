import {
  NET_WORTH_LEADERBOARD_TOP_SIZE,
  type NetWorthLeaderboardResponse,
} from '@beltwork/contracts'
import {
  netWorthCalculator,
  rankNetWorths,
  type ConstructionCurve,
  type NetWorth,
  type NetWorthValuation,
  type RankedNetWorth,
} from '@beltwork/domain'
import type { GameCatalog } from '@beltwork/game-config'
import type { NetWorthHoldingsReader } from '../ports/net-worth-holdings.js'

/**
 * The values of the net worth from the game config (ADR-0012, section 2): the `base_value_credits`
 * of every resource and the cost curve of every building.
 *
 * @param catalog The validated game config.
 * @returns The valuation.
 */
export function netWorthValuationFromCatalog(catalog: GameCatalog): NetWorthValuation {
  return {
    resourceValues: new Map(
      [...catalog.resourcesById.values()].map((resource) => [
        resource.id,
        resource.base_value_credits,
      ]),
    ),
    buildingCurves: new Map<string, ConstructionCurve>(
      [...catalog.buildingsById.values()].map((building) => [building.id, building]),
    ),
  }
}

/** One player on the board: their name, their net worth and its parts, and their rank. */
export type NetWorthBoardEntry = RankedNetWorth<
  NetWorth & { readonly playerId: string; readonly displayName: string }
>

/** The whole board at one instant: every player with a station, in rank order. */
export interface NetWorthBoard {
  /** When the holdings were read, in milliseconds since the epoch. */
  readonly computedAt: number
  readonly entries: readonly NetWorthBoardEntry[]
}

/** What {@link computeNetWorthBoard} runs on. */
export interface NetWorthBoardDeps {
  readonly holdings: NetWorthHoldingsReader
  readonly valuation: NetWorthValuation
}

/**
 * Computes the net worth leaderboard (ADR-0012): reads what every player holds, as stored, counts
 * each net worth (`netWorthCalculator`) and ranks them (`rankNetWorths`). It writes nothing.
 *
 * @param deps The read model and the valuation.
 * @param computedAt The clock time of the read, in milliseconds since the epoch.
 * @returns The board.
 */
export async function computeNetWorthBoard(
  deps: NetWorthBoardDeps,
  computedAt: number,
): Promise<NetWorthBoard> {
  const netWorth = netWorthCalculator(deps.valuation)
  const players = await deps.holdings.readAll()
  const entries = rankNetWorths(
    players.map((player) => ({
      playerId: player.playerId,
      displayName: player.displayName,
      ...netWorth(player),
    })),
  )
  return { computedAt, entries }
}

/**
 * The body of `GET /v1/leaderboard` for one caller: the top `NET_WORTH_LEADERBOARD_TOP_SIZE` rows
 * of the board, with the caller's row marked, and the caller's row with the parts of their net
 * worth, wherever it stands. Other players are shown by display name only.
 *
 * @param board The board.
 * @param playerId The caller.
 * @returns The response body; `own` is `null` when the caller is not on the board.
 */
export function toNetWorthLeaderboardResponse(
  board: NetWorthBoard,
  playerId: string,
): NetWorthLeaderboardResponse {
  const own = board.entries.find((entry) => entry.playerId === playerId)
  return {
    computed_at: new Date(board.computedAt).toISOString(),
    player_count: board.entries.length,
    entries: board.entries.slice(0, NET_WORTH_LEADERBOARD_TOP_SIZE).map((entry) => ({
      rank: entry.rank,
      display_name: entry.displayName,
      net_worth_credits: entry.totalCredits,
      is_own: entry.playerId === playerId,
    })),
    own:
      own === undefined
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
