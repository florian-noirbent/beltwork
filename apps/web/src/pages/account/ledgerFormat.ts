import { formatCredits } from '../../features/wallet/creditsFormat'

/** Formats of the ledger list. */

/**
 * A signed amount of whole credits: `+1,200 cr` for credits that reached an account, `-300 cr` for
 * credits that left it.
 *
 * @param credits The amount, never zero in a ledger entry.
 * @returns The text.
 */
export function formatSignedCredits(credits: number): string {
  return `${credits < 0 ? '-' : '+'}${formatCredits(Math.abs(credits))}`
}

/**
 * The date and time of an entry, in the player's locale.
 *
 * @param atMs Epoch milliseconds.
 * @returns The text.
 */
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
