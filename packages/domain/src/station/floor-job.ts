import type { ObservedStationCondition } from './conditions.js'
import {
  factoryJobRules,
  type FactoryBlockedReason,
  type FactoryCycle,
  type FactoryJob,
} from './factory.js'
import type { FloorInventory } from './floor-inventory.js'
import type { FactoryBlueprint, FactoryBuildingRules, RecipeLine, StationRules } from './rules.js'
import type { StationBuildingState } from './state.js'

/** A recipe line with its resource replaced by the resource's index on the floor. */
export interface FloorLine {
  readonly resource: number
  readonly amount: number
}

/** The mutable working copy of one job on a `FactoryFloor`, with its cycle in plain numbers. */
export interface FloorJob {
  readonly building: StationBuildingState
  readonly blueprint: FactoryBlueprint
  readonly buildingRules: FactoryBuildingRules
  readonly original: FactoryJob
  readonly inputs: readonly FloorLine[]
  readonly outputs: readonly FloorLine[]
  status: FactoryJob['status']
  blockedReason: FactoryBlockedReason | null
  cycleStartedAt: number
  cycleDurationMs: number
  cycleOutputPermille: number
  /** `null` when no cycle runs. */
  cycleEnd: number | null
  cyclesCompleted: number
  /** Remainder of each output line, in the order of `outputs`. */
  readonly remainders: number[]
  /** The cycle at full speed, computed at the first start. */
  fullSpeedCycle: Omit<FactoryCycle, 'startedAt'> | null
  /** The last factor below full speed and its duration: a station has few distinct factors. */
  slowed: { readonly permille: number; readonly durationMs: number } | null
  /** The `factory_blocked` condition of each reason, built the first time it is seen. */
  readonly blockedConditions: Partial<Record<FactoryBlockedReason, ObservedStationCondition>>
  changed: boolean
}

/**
 * The working copy of a building's job.
 *
 * @throws DomainError `invalid_station_state` when the config cannot run the job.
 */
export function openFloorJob(
  building: StationBuildingState,
  job: FactoryJob,
  rules: StationRules,
  inventory: FloorInventory,
): FloorJob {
  const { blueprint, buildingRules } = factoryJobRules(building, job, rules)
  const cycle = job.status === 'running' ? job.cycle : null
  const floorLine = ({ resourceKey, amount }: RecipeLine): FloorLine => ({
    resource: inventory.indexOf(resourceKey),
    amount,
  })
  return {
    building,
    blueprint,
    buildingRules,
    original: job,
    inputs: blueprint.inputs.map(floorLine),
    outputs: blueprint.outputs.map(floorLine),
    status: job.status,
    blockedReason: job.status === 'blocked' ? job.blockedReason : null,
    cycleStartedAt: cycle?.startedAt ?? 0,
    cycleDurationMs: cycle?.durationMs ?? 0,
    cycleOutputPermille: cycle?.outputPermille ?? 0,
    cycleEnd: cycle === null ? null : cycle.startedAt + cycle.durationMs,
    cyclesCompleted: job.cyclesCompleted,
    remainders: blueprint.outputs.map((line) => job.outputRemainders.get(line.resourceKey) ?? 0),
    fullSpeedCycle: null,
    slowed: null,
    blockedConditions: {},
    changed: false,
  }
}

/** The job that a working copy stands for. */
export function closeFloorJob(job: FloorJob): FactoryJob {
  const fields = {
    blueprintId: job.original.blueprintId,
    targetCycles: job.original.targetCycles,
    cyclesCompleted: job.cyclesCompleted,
    outputRemainders: new Map(
      job.blueprint.outputs.flatMap((line, index): [string, number][] => {
        const remainder = job.remainders[index] ?? 0
        return remainder === 0 ? [] : [[line.resourceKey, remainder]]
      }),
    ),
  }
  switch (job.status) {
    case 'running':
      return {
        ...fields,
        status: 'running',
        cycle: {
          startedAt: job.cycleStartedAt,
          durationMs: job.cycleDurationMs,
          outputPermille: job.cycleOutputPermille,
        },
      }
    case 'blocked':
      if (job.blockedReason === null) {
        throw new Error(`the blocked job of building ${job.building.id} has no reason`)
      }
      return { ...fields, status: 'blocked', blockedReason: job.blockedReason }
    case 'pending':
    case 'completed':
      return { ...fields, status: job.status }
  }
}
