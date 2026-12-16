import { formatUnits } from '../market/marketFormat'

/**
 * A number of players as text.
 *
 * @param count How many players.
 * @returns The text, such as `1 player` or `1,204 players`.
 */
export function formatPlayers(count: number): string {
  return `${formatUnits(count)} ${count === 1 ? 'player' : 'players'}`
}
