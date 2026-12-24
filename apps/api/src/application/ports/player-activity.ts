/** Counts the connections that the authentication step records (ADR-0011, section 5). */
export interface PlayerActivity<TTx> {
  /**
   * Pairs of a registered player and a UTC day on which that player connected. A guest who has
   * registered since counts with all their days. The adapter decides whether bots count.
   */
  countRegisteredPlayerDays(
    tx: TTx,
    range: { readonly fromDay: number; readonly toDay: number },
  ): Promise<number>
}
