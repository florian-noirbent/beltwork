import { miningRateAtAsteroid } from '@beltwork/domain'

/**
 * Units a rig launched now at an asteroid mines in one minute: the docks' rate of the station
 * snapshot times the asteroid's yield multiplier of the map, rounded to the nearest millionth.
 * It is `miningRateAtAsteroid` of `@beltwork/domain`, the function the launch applies to the same
 * docks' rate, so the asteroid panel shows the rate the server stores on the operation
 * (`apps/api/src/routes/mining-rate.routes.test.ts` checks the two agree).
 *
 * @param docksRateUnitsPerMin `docks_mining_rate_units_per_min` of the station snapshot, or `null`
 *   without built docks.
 * @param yieldMultiplier `yield_multiplier` of the scanned asteroid, or `undefined` when unknown.
 * @returns The rate in units per minute, or `null` when either factor is missing.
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

/**
 * Formats a mining rate for display, with at most two decimals.
 *
 * @param unitsPerMin Units per minute.
 * @returns Such as `75.21 units/min`.
 */
export function formatMiningRate(unitsPerMin: number): string {
  return `${unitsPerMin.toLocaleString('en-US', { maximumFractionDigits: 2 })} units/min`
}
