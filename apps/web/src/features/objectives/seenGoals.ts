const keyOf = (playerId: string) => `beltwork.seen-goals.${playerId}`

/** For a browser that blocks the storage or has no room left: until the page closes. */
const memory = new Map<string, readonly string[]>()

/**
 * The goals that the game has told the player about in this browser, so that one reached while the
 * page was closed is still told, and none twice. `null` for a player it does not know yet: what they
 * have reached is old news.
 */
export function readSeenGoals(playerId: string): ReadonlySet<string> | null {
  const remembered = memory.get(playerId)
  const stored = readStorage(playerId)
  return remembered === undefined && stored === null
    ? null
    : new Set([...(remembered ?? []), ...(stored ?? [])])
}

function readStorage(playerId: string): readonly string[] | null {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(keyOf(playerId)) ?? 'null')
    return Array.isArray(value) ? value : null
  } catch {
    return null
  }
}

export function saveSeenGoals(playerId: string, goalIds: readonly string[]): void {
  goalIds = [...new Set(goalIds)]
  memory.set(playerId, goalIds)
  try {
    localStorage.setItem(keyOf(playerId), JSON.stringify(goalIds))
  } catch {
    // The memory has them.
  }
}

/** For the tests: as if the page was loaded again. */
export function forgetSeenGoalsInMemory(): void {
  memory.clear()
}
