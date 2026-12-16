/**
 * The format of an amount of credits, shared by the shell header, the ledger list and the market
 * page.
 */

const creditsFormat = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 })

/**
 * Whole credits: `12,345 cr`.
 *
 * @param credits Whole credits.
 * @returns The text.
 */
export function formatCredits(credits: number): string {
  return `${creditsFormat.format(credits)} cr`
}
