/** Milliseconds in one minute: rig speeds in the config are per minute. */
const MS_PER_MINUTE = 60_000

/**
 * Time a rig needs to fly a distance, rounded up to the next millisecond.
 *
 * @param distanceUnits Distance in map units (`distanceUnits` of `geometry/point.ts`).
 * @param moveSpeedUnitsPerMin Rig speed from the config, greater than zero.
 * @returns Duration in whole milliseconds. Zero for a distance of zero or less, or one that is not
 *   a finite number. It never decreases when the distance grows.
 */
export function travelDurationMs(distanceUnits: number, moveSpeedUnitsPerMin: number): number {
  if (!Number.isFinite(distanceUnits) || distanceUnits <= 0) {
    return 0
  }

  return Math.max(0, Math.ceil((distanceUnits / moveSpeedUnitsPerMin) * MS_PER_MINUTE))
}

/**
 * Time a rig needs to mine a quantity, rounded up to the next millisecond.
 *
 * @param quantityUnits Units to mine.
 * @param miningRateUnitsPerMin Mining rate of the operation (`miningRateUnitsPerMin`), greater
 *   than zero.
 * @returns Duration in whole milliseconds. Zero for a quantity of zero or less, or one that is not
 *   a finite number. It never decreases when the quantity grows.
 */
export function miningDurationMs(quantityUnits: number, miningRateUnitsPerMin: number): number {
  if (!Number.isFinite(quantityUnits) || quantityUnits <= 0) {
    return 0
  }

  return Math.max(0, Math.ceil((quantityUnits / miningRateUnitsPerMin) * MS_PER_MINUTE))
}

/**
 * Whole units a rig has mined after some time in the mining phase, rounded down and capped at
 * the quantity it set out to mine.
 *
 * @param elapsedMs Time spent mining so far.
 * @param quantityTarget Units the rig mines in the whole phase.
 * @param miningRateUnitsPerMin Mining rate of the operation (`miningRateUnitsPerMin`), greater
 *   than zero.
 * @returns Units in `[0, quantityTarget]`. Zero when nothing elapsed or nothing is to be mined,
 *   and `quantityTarget` once `miningDurationMs(quantityTarget, speed)` has elapsed. The second
 *   rule is checked first: the rounding of the two divisions could otherwise leave one unit short
 *   at the end of the phase (2006 units at 1000 per minute end at 120360 ms, where the division
 *   alone gives 2005).
 */
export function minedQuantityByElapsedMs(
  elapsedMs: number,
  quantityTarget: number,
  miningRateUnitsPerMin: number,
): number {
  if (quantityTarget <= 0 || elapsedMs <= 0) {
    return 0
  }
  if (elapsedMs >= miningDurationMs(quantityTarget, miningRateUnitsPerMin)) {
    return quantityTarget
  }

  const mined = Math.floor((elapsedMs / MS_PER_MINUTE) * miningRateUnitsPerMin)
  return Math.max(0, Math.min(quantityTarget, mined))
}
