import { t } from '@lingui/core/macro'
import { miningRateAtAsteroid } from '@beltwork/domain'
import { numberFormat } from '../../i18n/format'

/**
 * For a rig launched now. It is the function the launch applies to the same docks' rate, so the
 * panel shows the rate the server stores (`apps/api/src/routes/mining-rate.routes.test.ts` checks
 * it).
 */
export function launchMiningRateUnitsPerMin(
  docksRateUnitsPerMin: number | null,
  yieldMultiplier: number | undefined,
): number | null {
  if (docksRateUnitsPerMin === null || yieldMultiplier === undefined) {
    return null
  }
  return miningRateAtAsteroid(docksRateUnitsPerMin, yieldMultiplier)
}

export function formatMiningRate(unitsPerMin: number): string {
  return t`${numberFormat({ maximumFractionDigits: 2 }).format(unitsPerMin)} units/min`
}
