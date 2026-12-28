import { COMMANDER_PORTRAIT_COUNT } from '@beltwork/contracts'

/**
 * A random commander portrait, stored when an account is created (a guest, a Google sign-up or a
 * bot), so every new player starts with a face of their own until they pick one.
 *
 * @param random Source of numbers in [0, 1); `Math.random` by default.
 * @returns A portrait from 1 to `COMMANDER_PORTRAIT_COUNT`.
 */
export function randomCommanderPortrait(random: () => number = Math.random): number {
  return Math.min(COMMANDER_PORTRAIT_COUNT, Math.floor(random() * COMMANDER_PORTRAIT_COUNT) + 1)
}

/**
 * The commander portrait of a player created before portraits were stored, who has not picked
 * one: a hash (FNV-1a, 32 bits) of the player id, so it stays the same between requests.
 *
 * @param playerId The player's id.
 * @returns A portrait from 1 to `COMMANDER_PORTRAIT_COUNT`.
 */
export function defaultCommanderPortrait(playerId: string): number {
  let hash = 0x811c9dc5
  for (let index = 0; index < playerId.length; index += 1) {
    hash ^= playerId.charCodeAt(index)
    hash = Math.imul(hash, 0x01000193) >>> 0
  }
  return (hash % COMMANDER_PORTRAIT_COUNT) + 1
}

/**
 * The portrait a profile shows: the one the player picked, else `defaultCommanderPortrait`.
 *
 * @param playerId The player's id.
 * @param picked The stored `players.portrait`, `null` until the player picks one.
 * @returns A portrait from 1 to `COMMANDER_PORTRAIT_COUNT`.
 */
export function commanderPortrait(playerId: string, picked: number | null): number {
  return picked ?? defaultCommanderPortrait(playerId)
}
