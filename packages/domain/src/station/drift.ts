import type { DeepReadonly, LevelScaling } from '@beltwork/game-config'
import { evaluateStat } from '../buildings/level-scaling.js'
import { MILLIONTHS_PER_UNIT } from '../quantity.js'
import type { RecipeLine, StationRules } from './rules.js'
import type { StationState } from './state.js'
import type { ConsumptionRate } from './water.js'

const MS_PER_HOUR = 3_600_000

/** What moves the station (ADR-0020). */
export interface ThrusterRules {
  readonly buildingType: string
  /** In map units per hour. */
  readonly speedScaling: DeepReadonly<LevelScaling>
  /** Burned per map unit on the way. */
  readonly consumesPerUnit: readonly RecipeLine[]
  /** The longest a course takes without a stop. */
  readonly maxCourseMs: number
}

/**
 * What a course at a speed burns: the closest whole number of millionths of a unit per millisecond,
 * so that the burn stays exact (ADR-0007, section 6), and at least 1.
 */
export function driftConsumption(
  speedUnitsPerHour: number,
  thrusters: ThrusterRules | null,
): ConsumptionRate[] {
  return (thrusters?.consumesPerUnit ?? []).map(({ resourceKey, amount }) => ({
    resourceKey,
    millionthsPerMs: Math.max(
      1,
      Math.round((speedUnitsPerHour * amount * MILLIONTHS_PER_UNIT) / MS_PER_HOUR),
    ),
  }))
}

/** What a course that starts now is like. */
export interface DriftAbility {
  readonly speedUnitsPerHour: number
  /** The longest course. */
  readonly reachUnits: number
  readonly consumption: readonly ConsumptionRate[]
}

/** Of thrusters at a level, or `null` below level 1. */
export function driftSpeedUnitsPerHour(level: number, thrusters: ThrusterRules): number | null {
  return level < 1 ? null : evaluateStat(thrusters.speedScaling, level)
}

/** `null` without built thrusters. */
export function driftAbility(
  station: Pick<StationState, 'buildings'>,
  { thrusters }: Pick<StationRules, 'thrusters'>,
): DriftAbility | null {
  const building = station.buildings.find(
    ({ buildingType }) => buildingType === thrusters?.buildingType,
  )
  if (thrusters === null || building === undefined) {
    return null
  }
  const speedUnitsPerHour = driftSpeedUnitsPerHour(building.level, thrusters)
  return speedUnitsPerHour === null
    ? null
    : {
        speedUnitsPerHour,
        reachUnits: (speedUnitsPerHour * thrusters.maxCourseMs) / MS_PER_HOUR,
        consumption: driftConsumption(speedUnitsPerHour, thrusters),
      }
}

/**
 * Whether a factory cycle may run dry, or bring back, what the course burns. The station then stops or
 * moves on at the cycle, so no cycle may be skipped.
 */
export function doJobsMoveDrift(state: StationState, rules: StationRules): boolean {
  const { thrusters } = rules
  if (state.course === null || thrusters === null) {
    return false
  }
  const burned = new Set(thrusters.consumesPerUnit.map(({ resourceKey }) => resourceKey))
  return state.buildings.some(({ job }) => {
    const blueprint = job === null ? undefined : rules.blueprints.get(job.blueprintId)
    return [...(blueprint?.inputs ?? []), ...(blueprint?.outputs ?? [])].some(({ resourceKey }) =>
      burned.has(resourceKey),
    )
  })
}
