import { formatCredits } from '../../features/wallet/creditsFormat'

/** `+1,200 cr` or `-300 cr`. */
export function formatSignedCredits(credits: number): string {
  return `${credits < 0 ? '-' : '+'}${formatCredits(Math.abs(credits))}`
}

export function formatEntryTime(atMs: number): string {
  return new Date(atMs).toLocaleString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  })
}
