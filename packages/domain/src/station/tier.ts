/**
 * The visual tier of a station (`gameconfig/buildings.json`, `station_tiers`): a station whose
 * built buildings add up to at least a tier's `min_total_levels` levels shows that tier's image.
 * The tier is cosmetic. No rule reads it, and there is still no station level (decision D5,
 * ADR-0005).
 */

/** A tier as the config defines it. */
export type StationTierRule = {
  tier: number
  min_total_levels: number
}

/**
 * @param buildings The station's buildings with their built level: 0 while a building is under
 *   construction, which adds nothing.
 * @param tiers The tiers of the config, by ascending `min_total_levels`, the first at 0.
 * @returns The highest tier whose threshold the sum of the levels reaches, or 1 when the list is
 *   empty.
 */
export function stationTier(
  buildings: readonly { level: number }[],
  tiers: readonly StationTierRule[],
): number {
  const totalLevels = buildings.reduce((total, building) => total + Math.max(0, building.level), 0)
  let reached = 1
  for (const rule of tiers) {
    if (totalLevels >= rule.min_total_levels) {
      reached = rule.tier
    }
  }
  return reached
}
