import type { BuildingDefinition, DeepReadonly, StatIncreaseCost } from '@beltwork/game-config'
import { assertBuildingLevel } from '../buildings/level.js'
import { evaluateStat, findLevelScaling } from '../buildings/level-scaling.js'

export type ConstructionCurve = DeepReadonly<
  Pick<
    BuildingDefinition,
    | 'base_build_cost'
    | 'base_build_time_sec'
    | 'upgrade_curve'
    | 'level_extra_costs'
    | 'stat_increase_costs'
  > &
    Partial<Pick<BuildingDefinition, 'level_scaling'>>
>

export type ResourceQuantities = Readonly<Record<string, number>>

/**
 * Powers of a decimal multiplier are not exact in floating point: `100 * 1.1 ** 2` is
 * `121.00000000000001`, which must round up to 121 and not to 122.
 */
const WHOLE_NUMBER_TOLERANCE = 1e-9

/**
 * Rounds up, treating a value within {@link WHOLE_NUMBER_TOLERANCE} of a whole number as that
 * number.
 */
function ceilToWhole(value: number): number {
  const nearest = Math.round(value)
  if (Math.abs(value - nearest) <= WHOLE_NUMBER_TOLERANCE * Math.max(1, Math.abs(value))) {
    return nearest
  }
  return Math.ceil(value)
}

function scaledToLevel(base: number, multiplier: number, level: number): number {
  assertBuildingLevel(level)
  return ceilToWhole(base * multiplier ** (level - 1))
}

function addTo(cost: Map<string, number>, resourceId: string, amount: number): void {
  cost.set(resourceId, (cost.get(resourceId) ?? 0) + amount)
}

/**
 * The rank of a level among the levels, from 2 on, at which a stat rises, or 0 when it does not
 * rise there.
 */
function statIncreaseRank(
  building: ConstructionCurve,
  increaseCost: DeepReadonly<StatIncreaseCost>,
  level: number,
): number {
  const scaling = findLevelScaling(building.level_scaling ?? [], increaseCost.stat)
  if (scaling === undefined) {
    throw new Error(
      `the building has a stat_increase_costs entry for ${increaseCost.stat}, which it does not scale`,
    )
  }
  const risesAt = (atLevel: number): boolean =>
    evaluateStat(scaling, atLevel) > evaluateStat(scaling, atLevel - 1)
  if (level < 2 || !risesAt(level)) {
    return 0
  }
  let rank = 0
  for (let atLevel = 2; atLevel <= level; atLevel += 1) {
    if (risesAt(atLevel)) {
      rank += 1
    }
  }
  return rank
}

/**
 * Resources it costs to reach a level (ADR-0005, section 3): the base cost, the extra costs whose
 * `from_level` is reached, and the stat increase costs at a level where the stat rises. Each part
 * is rounded up on its own. The level is not checked against `max_level`: `constructionBlockers`
 * does that.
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
  for (const increaseCost of building.stat_increase_costs ?? []) {
    const rank = statIncreaseRank(building, increaseCost, level)
    if (rank === 0) {
      continue
    }
    for (const [resourceId, baseAmount] of Object.entries(increaseCost.cost)) {
      addTo(
        cost,
        resourceId,
        scaledToLevel(baseAmount, increaseCost.cost_multiplier_per_increase, rank),
      )
    }
  }
  return Object.fromEntries(cost)
}

/** In whole seconds. `speed` divides the time. */
export function constructionDurationMs(
  building: ConstructionCurve,
  level: number,
  speed = 1,
): number {
  const seconds = scaledToLevel(
    building.base_build_time_sec,
    building.upgrade_curve.time_multiplier_per_level,
    level,
  )
  return Math.ceil(seconds / speed) * 1000
}
