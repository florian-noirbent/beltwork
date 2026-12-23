/**
 * Port of the record of player connections (ADR-0011, section 5, D32) as the contract creation reads
 * it. The authentication step writes the record (`infra/player-connections.ts`,
 * `recordPlayerConnection`); this port only counts it. The Drizzle adapter is
 * `DrizzlePlayerActivity` in the same file.
 */
export interface PlayerActivity<TTx> {
  /**
   * Counts the connection days of registered players in a range of UTC days: the pairs of a player
   * whose account is not a guest's and a day of the range on which that player connected. A guest
   * is not counted, and a guest who has registered since is counted with all their days. The
   * adapter decides whether bot players, who are registered, are counted. It takes no lock.
   *
   * @param tx Transaction of the caller.
   * @param range The UTC days to count, as instants: `fromDay` is the first day's 00:00 UTC, and
   *   `toDay` the 00:00 UTC that ends the last day.
   * @returns A whole number of at least zero.
   */
  countRegisteredPlayerDays(
    tx: TTx,
    range: { readonly fromDay: number; readonly toDay: number },
  ): Promise<number>
}
