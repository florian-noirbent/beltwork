import { t } from '@lingui/core/macro'
import { formatConstructionDuration } from '../station/panels/construction/constructionOrder'
import { dateLocale, formatPercent, numberFormat } from '../../i18n/format'

const unitPriceFormat = numberFormat({
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
})
const unitsFormat = numberFormat({ maximumFractionDigits: 0 })

/** The API does not round it: `1,234.57 cr`. */
export function formatUnitPrice(credits: number): string {
  return t`${unitPriceFormat.format(credits)} cr`
}

/** `+1.20 cr`, `-0.35 cr` or `0.00 cr`. */
export function formatPriceChange(credits: number): string {
  const rounded = Math.round(credits * 100) / 100
  if (rounded === 0) {
    return formatUnitPrice(0)
  }
  return `${rounded > 0 ? '+' : '-'}${formatUnitPrice(Math.abs(rounded))}`
}

/** `12,345` */
export function formatUnits(units: number): string {
  return unitsFormat.format(units)
}

/** With up to two decimals: `5.6%`. */
export function formatRate(rate: number): string {
  return formatPercent(rate, 2)
}

/** Its two largest units, rounded up (`formatConstructionDuration`). */
export function formatDurationMs(ms: number): string {
  return formatConstructionDuration(ms / 1000)
}

/** In the player's locale. */
export function formatClockTime(atMs: number): string {
  return new Date(atMs).toLocaleTimeString(dateLocale(), {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  })
}

/** For an instant that may be days away. */
export function formatDayTime(atMs: number): string {
  return new Date(atMs).toLocaleString(dateLocale(), {
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
  })
}
