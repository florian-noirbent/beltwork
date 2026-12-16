import type { BuildingDefinition, DeepReadonly } from '@beltwork/game-config'
import { assertBuildingLevel } from '../buildings/level.js'

/** The fields of a `buildings.json` entry that set what a level costs and how long it takes. */
export type ConstructionCurve = DeepReadonly<
  Pick<
    BuildingDefinition,
    'base_build_cost' | 'base_build_time_sec' | 'upgrade_curve' | 'level_extra_costs'
  >
>

/** Whole units per resource id, such as a construction cost. */
export type ResourceQuantities = Readonly<Record<string, number>>

/**
 * Relative distance to a whole number under which a product counts as that whole number. Powers
 * of a decimal multiplier are not exact in floating point: `100 * 1.1 ** 2` is
 * `121.00000000000001`, which must round up to 121 and not to 122.
 */
const WHOLE_NUMBER_TOLERANCE = 1e-9

/**
 * Rounds up to a whole number, treating a value within {@link WHOLE_NUMBER_TOLERANCE} (relative)
 * of a whole number as that number.
 */
function ceilToWhole(value: number): number {
  const nearest = Math.round(value)
  if (Math.abs(value - nearest) <= WHOLE_NUMBER_TOLERANCE * Math.max(1, Math.abs(value))) {
    return nearest
  }
  return Math.ceil(value)
}

/** `base * multiplier ^ (level - 1)`, rounded up to a whole number. */
function scaledToLevel(base: number, multiplier: number, level: number): number {
  assertBuildingLevel(level)
  return ceilToWhole(base * multiplier ** (level - 1))
}

/** Adds `amount` units of a resource to a cost being built, keeping the first position of each. */
function addTo(cost: Map<string, number>, resourceId: string, amount: number): void {
  cost.set(resourceId, (cost.get(resourceId) ?? 0) + amount)
}

/**
 * Resources it costs to reach a level: to construct the building for level 1, or to upgrade it
 * from `level - 1` for a higher level (ADR-0005, section 3).
 *
 * - Each resource of `base_build_cost` is multiplied by
 *   `upgrade_curve.cost_multiplier_per_level ^ (level - 1)` and rounded up to a whole unit.
 * - Each entry of `level_extra_costs` whose `from_level` the level has reached adds, per resource
 *   of its `cost`, that amount times its `cost_multiplier_per_level ^ (level - from_level)`,
 *   rounded up to a whole unit (roadmap item `P3-09`). Below its `from_level` it adds nothing.
 *   A resource named more than once is summed, each part rounded on its own.
 *
 * A cost holds resources only: credits are never a building cost (decision D8). The level is not
 * checked against `max_level`: `constructionBlockers` reports a level above it.
 *
 * @example
 * // Storage: 50 metals and 25 carbon materials at level 1, multiplier 1.55.
 * constructionCost(storage, 2) // { metals: 78, carbon_materials: 39 } (77.5 and 38.75 rounded up)
 * // With an extra cost of 2 station parts from level 5, multiplier 1.5:
 * constructionCost(storage, 6) // { metals: 448, carbon_materials: 224, station_parts: 3 }
 *
 * @param building The building's cost curve and extra level costs.
 * @param level Level to reach, a whole number of at least 1.
 * @returns Whole units per resource: the resources of `base_build_cost` in config order, then the
 * resources that only the reached extra costs name, in config order.
 * @throws DomainError `invalid_level` when `level` is not a whole number of at least 1.
 */
export function constructionCost(building: ConstructionCurve, level: number): ResourceQuantities {
  assertBuildingLevel(level)
  const cost = new Map<string, number>()
  const multiplier = building.upgrade_curve.cost_multiplier_per_level
  for (const [resourceId, baseAmount] of Object.entries(building.base_build_cost)) {
    addTo(cost, resourceId, scaledToLevel(baseAmount, multiplier, level))
  }
  for (const extraCost of building.level_extra_costs ?? []) {
    if (level < extraCost.from_level) {
      continue
    }
    // The extra cost counts its levels from its own `from_level`, its level 1.
    const extraLevel = level - extraCost.from_level + 1
    for (const [resourceId, baseAmount] of Object.entries(extraCost.cost)) {
      addTo(
        cost,
        resourceId,
        scaledToLevel(baseAmount, extraCost.cost_multiplier_per_level, extraLevel),
      )
    }
  }
  return Object.fromEntries(cost)
}

/**
 * Time it takes to reach a level: `base_build_time_sec * time_multiplier_per_level ^ (level - 1)`,
 * rounded up to a whole second and given in milliseconds, the unit of every domain duration.
 *
 * @example
 * // Fusion reactor: 180 seconds at level 1, multiplier 1.45.
 * constructionDurationMs(fusionReactor, 2) // 261_000
 *
 * @param building The building's time curve.
 * @param level Level to reach, a whole number of at least 1.
 * @returns Duration in milliseconds, a whole number of seconds.
 * @throws DomainError `invalid_level` when `level` is not a whole number of at least 1.
 */
export function constructionDurationMs(building: ConstructionCurve, level: number): number {
  const seconds = scaledToLevel(
    building.base_build_time_sec,
    building.upgrade_curve.time_multiplier_per_level,
    level,
  )
  return seconds * 1000
}
