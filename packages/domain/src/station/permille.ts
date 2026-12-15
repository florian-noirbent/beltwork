/**
 * Thousandths in one: the scale of the power, heat and station efficiency factors of ADR-0007
 * (sections 4, 5 and 7), which are whole numbers of thousandths so that the UI shows them as they
 * are and two settles never disagree.
 */
export const PERMILLE = 1000

/**
 * How much of a demand a supply covers, in whole thousandths, at most 1000: `1000` when nothing is
 * demanded, otherwise `min(1000, floor(1000 * supply / demand))`. It is the power factor of
 * ADR-0007, section 4 (generation against draw) and the heat factor of section 5 (dissipation
 * against heat produced).
 *
 * @example
 * coveragePermille(3_600, 5_000) // 720
 *
 * @param supply What is supplied, a whole number of at least 0.
 * @param demand What is demanded, a whole number of at least 0, in the unit of `supply`.
 * @returns A whole number from 0 to 1000.
 */
export function coveragePermille(supply: number, demand: number): number {
  if (demand === 0) {
    return PERMILLE
  }
  return Math.min(PERMILLE, Math.floor((PERMILLE * supply) / demand))
}
