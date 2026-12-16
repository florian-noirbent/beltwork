import { formatConstructionDuration } from '../station/panels/construction/constructionOrder'

/** Formats of the market page. */

const unitPriceFormat = new Intl.NumberFormat('en-US', {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
})
const creditsFormat = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 })
const unitsFormat = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 })

/**
 * A price per unit, which the API does not round: `1,234.57 cr`.
 *
 * @param credits Credits per unit.
 * @returns The text.
 */
export function formatUnitPrice(credits: number): string {
  return `${unitPriceFormat.format(credits)} cr`
}

/**
 * A signed change of a price per unit: `+1.20 cr`, `-0.35 cr` or `0.00 cr`.
 *
 * @param credits The change, in credits per unit.
 * @returns The text.
 */
export function formatPriceChange(credits: number): string {
  const rounded = Math.round(credits * 100) / 100
  if (rounded === 0) {
    return formatUnitPrice(0)
  }
  return `${rounded > 0 ? '+' : '-'}${formatUnitPrice(Math.abs(rounded))}`
}

/**
 * Whole credits: `12,345 cr`.
 *
 * @param credits Whole credits.
 * @returns The text.
 */
export function formatCredits(credits: number): string {
  return `${creditsFormat.format(credits)} cr`
}

/**
 * Whole units: `12,345`.
 *
 * @param units Whole units.
 * @returns The text.
 */
export function formatUnits(units: number): string {
  return unitsFormat.format(units)
}

/**
 * A rate as a percentage with up to two decimals: `5.6%`.
 *
 * @param rate A fraction, such as `0.056`.
 * @returns The text.
 */
export function formatRate(rate: number): string {
  return `${Math.round(rate * 10_000) / 100}%`
}

/**
 * A duration, with its two largest units, rounded up (`formatConstructionDuration`).
 *
 * @param ms Milliseconds.
 * @returns The text, such as `3m 05s`.
 */
export function formatDurationMs(ms: number): string {
  return formatConstructionDuration(ms / 1000)
}

/**
 * A clock time of the player's locale: when a freighter arrives or returns.
 *
 * @param atMs Epoch milliseconds.
 * @returns The text.
 */
export function formatClockTime(atMs: number): string {
  return new Date(atMs).toLocaleTimeString(undefined, {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  })
}
