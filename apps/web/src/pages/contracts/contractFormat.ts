import { formatUnits } from '../market/marketFormat'

export function formatPlayers(count: number): string {
  return `${formatUnits(count)} ${count === 1 ? 'player' : 'players'}`
}
