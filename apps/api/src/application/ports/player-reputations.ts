/** Of a hub: whose contracts a delivery fills. */
export type ReputationOperator = 'mars' | 'moon'

/** In points. */
export type PlayerReputation = Readonly<Record<ReputationOperator, number>>

export interface ReputationGain {
  readonly playerId: string
  readonly points: number
}

/**
 * The reputation of the players, on the row of their station on the leaderboard (ADR-0022). It is a
 * read model: the contributions and their bonuses are the source.
 */
export interface PlayerReputations<TTx> {
  /** Zero for a player without a row. */
  find(tx: TTx, playerId: string): Promise<PlayerReputation>

  /**
   * Locks the rows of the players in ascending station id and adds the points. A player without a
   * station is skipped. Call it before a write to the contributions of a player whose station is not
   * locked: the deletion of an account takes both in that order.
   */
  add(tx: TTx, operator: ReputationOperator, gains: readonly ReputationGain[]): Promise<void>
}
