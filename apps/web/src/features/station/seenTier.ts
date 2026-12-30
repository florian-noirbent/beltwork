const keyOf = (playerId: string) => `beltwork.seen-tier.${playerId}`

/** The highest station tier that this browser has shown to the player, or `null`. */
export function readSeenTier(playerId: string): number | null {
  try {
    const tier = Number(localStorage.getItem(keyOf(playerId)))
    return Number.isInteger(tier) && tier > 0 ? tier : null
  } catch {
    return null
  }
}

export function saveSeenTier(playerId: string, tier: number): void {
  try {
    localStorage.setItem(keyOf(playerId), String(tier))
  } catch {
    // The page remembers it until it closes.
  }
}
