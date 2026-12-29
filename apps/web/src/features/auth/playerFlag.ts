/** What this browser remembers once per player, such as a popup that was closed. */
export type PlayerFlag = {
  isSet: (playerId: string) => boolean
  /** A browser that blocks the storage forgets it at the next visit. */
  set: (playerId: string) => void
}

export function playerFlag(name: string): PlayerFlag {
  const keyOf = (playerId: string) => `beltwork.${name}.${playerId}`
  return {
    isSet: (playerId) => {
      try {
        return localStorage.getItem(keyOf(playerId)) !== null
      } catch {
        return false
      }
    },
    set: (playerId) => {
      try {
        localStorage.setItem(keyOf(playerId), 'closed')
      } catch {
        // Nothing to do.
      }
    },
  }
}
