import { formatCredits } from '../../features/wallet/creditsFormat'
import { dateLocale } from '../../i18n/format'

/** `+1,200 cr` or `-300 cr`. */
export function formatSignedCredits(credits: number): string {
  return `${credits < 0 ? '-' : '+'}${formatCredits(Math.abs(credits))}`
}

export function formatEntryTime(atMs: number): string {
  return new Date(atMs).toLocaleString(dateLocale(), {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  })
}
