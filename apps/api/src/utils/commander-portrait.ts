import { COMMANDER_PORTRAIT_COUNT } from '@beltwork/contracts'

/**
 * A random commander portrait, stored when an account is created (a guest, a Google sign-up or a
 * bot), so every new player starts with a face of their own until they pick one. `random` gives
 * numbers in [0, 1).
 */
export function randomCommanderPortrait(random: () => number = Math.random): number {
  return Math.min(COMMANDER_PORTRAIT_COUNT, Math.floor(random() * COMMANDER_PORTRAIT_COUNT) + 1)
}

/**
 * The commander portrait of a player created before portraits were stored, who has not picked
 * one: a hash (FNV-1a, 32 bits) of the player id, so it stays the same between requests.
 */
export function defaultCommanderPortrait(playerId: string): number {
  let hash = 0x811c9dc5
  for (let index = 0; index < playerId.length; index += 1) {
    hash ^= playerId.charCodeAt(index)
    hash = Math.imul(hash, 0x01000193) >>> 0
  }
  return (hash % COMMANDER_PORTRAIT_COUNT) + 1
}

/** The portrait a profile shows: the stored `players.portrait`, else `defaultCommanderPortrait`. */
export function commanderPortrait(playerId: string, stored: number | null): number {
  return stored ?? defaultCommanderPortrait(playerId)
}
