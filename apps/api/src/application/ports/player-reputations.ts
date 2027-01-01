/** Of a hub: whose contracts a delivery fills. */
export type ReputationOperator = 'mars' | 'moon'

/** The belt gives points for the help crates sent to other players (ADR-0023). */
export type ReputationKind = ReputationOperator | 'belt'

/** In points. */
export type PlayerReputation = Readonly<Record<ReputationKind, number>>

export interface ReputationGain {
  readonly playerId: string
  readonly points: number
}

/**
 * The reputation of the players, on the row of their station on the leaderboard (ADR-0022). It is a
 * read model: the contributions, their bonuses and the help crates sent are the source.
 */
export interface PlayerReputations<TTx> {
  /** Zero for a player without a row. */
  find(tx: TTx, playerId: string): Promise<PlayerReputation>

  /**
   * Locks the rows of the players in ascending station id and adds the points. A player without a
   * station is skipped. Call it before a write to the contributions of a player whose station is not
   * locked: the deletion of an account takes both in that order.
   */
  add(tx: TTx, kind: ReputationKind, gains: readonly ReputationGain[]): Promise<void>
}
