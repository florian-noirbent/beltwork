/**
 * The scale of the power, heat and station factors (ADR-0007): whole thousandths, so that two
 * settles never disagree.
 */
export const PERMILLE = 1000

/** `min(1000, floor(1000 * supply / demand))`, and 1000 when nothing is demanded. */
export function coveragePermille(supply: number, demand: number): number {
  if (demand === 0) {
    return PERMILLE
  }
  return Math.min(PERMILLE, Math.floor((PERMILLE * supply) / demand))
}
