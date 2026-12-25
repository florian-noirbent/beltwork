import { COMMANDER_PORTRAIT_COUNT } from '@beltwork/contracts'

/**
 * The commander portrait of a player who has not picked one: a hash (FNV-1a, 32 bits) of the
 * player id, so the portrait stays the same between requests and looks random from one player to
 * the next. New players, guests and bots all get one this way.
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
