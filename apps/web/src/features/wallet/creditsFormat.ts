import { t } from '@lingui/core/macro'
import { numberFormat } from '../../i18n/format'
const creditsFormat = numberFormat({ maximumFractionDigits: 0 })

/** `12,345 cr` */
export function formatCredits(credits: number): string {
  return t`${creditsFormat.format(credits)} cr`
}
