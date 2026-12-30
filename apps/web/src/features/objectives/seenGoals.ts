const keyOf = (playerId: string) => `beltwork.seen-goals.${playerId}`

/** For a browser that blocks the storage: until the page closes. */
const memory = new Map<string, readonly string[]>()

/**
 * The goals that the game has told the player about in this browser, so that one reached while the
 * page was closed is still told, and none twice. `null` for a player it does not know yet: what they
 * have reached is old news.
 */
export function readSeenGoals(playerId: string): ReadonlySet<string> | null {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(keyOf(playerId)) ?? 'null')
    if (Array.isArray(value)) {
      return new Set(value)
    }
  } catch {
    // The memory may know.
  }
  const remembered = memory.get(playerId)
  return remembered === undefined ? null : new Set(remembered)
}

export function saveSeenGoals(playerId: string, goalIds: readonly string[]): void {
  memory.set(playerId, goalIds)
  try {
    localStorage.setItem(keyOf(playerId), JSON.stringify(goalIds))
  } catch {
    // The memory has them.
  }
}
