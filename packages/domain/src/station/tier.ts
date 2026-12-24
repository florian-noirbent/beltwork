/**
 * The visual tier of a station (`station_tiers` in `gameconfig/buildings.json`). It is cosmetic: no
 * rule reads it.
 */

type StationTierRule = {
  tier: number
  min_total_levels: number
}

/** The highest tier whose threshold the sum of the levels reaches, or 1. */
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
