import type { NetWorthHoldings } from '@beltwork/domain'

/** What one player holds, with the name the leaderboard shows. */
export interface PlayerHoldings extends NetWorthHoldings {
  readonly playerId: string
  readonly displayName: string
}

/**
 * Port of the read model of the net worth leaderboard (ADR-0012): what every player with a station
 * holds, as stored. The Drizzle adapter is `infra/net-worth-holdings.ts`.
 *
 * It opens its own transaction, which reads one snapshot of the database, so a trip that completes
 * while it runs is counted once, on its freighter or in the inventory. It takes no lock and settles
 * no station: each station is read as its last settlement saved it (ADR-0012, section 4).
 */
export interface NetWorthHoldingsReader {
  /**
   * Reads the holdings of every player who has a station. A player without a wallet or a transit
   * account, created before the ledger existed, holds zero credits in it.
   *
   * @returns One entry per player, in no particular order.
   */
  readAll(): Promise<PlayerHoldings[]>
}
