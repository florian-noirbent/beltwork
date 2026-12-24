import { miningRateAtAsteroid } from '@beltwork/domain'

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
  return `${unitsPerMin.toLocaleString('en-US', { maximumFractionDigits: 2 })} units/min`
}
