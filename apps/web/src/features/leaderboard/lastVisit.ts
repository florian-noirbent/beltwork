const keyOf = (stationId: string) => `beltwork.leaderboard-rank.${stationId}`

/** The rank that this browser showed to the player at the last visit of the leaderboard, or `null`. */
export function readLastRank(stationId: string): number | null {
  try {
    const rank = Number(localStorage.getItem(keyOf(stationId)))
    return Number.isInteger(rank) && rank > 0 ? rank : null
  } catch {
    return null
  }
}

export function saveLastRank(stationId: string, rank: number): void {
  try {
    localStorage.setItem(keyOf(stationId), String(rank))
  } catch {
    // Nothing to compare with at the next visit.
  }
}
