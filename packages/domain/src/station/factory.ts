import { evaluateStat } from '../buildings/level-scaling.js'
import { DomainError } from '../errors.js'
import type { FactoryBlueprint, FactoryBuildingRules, StationRules } from './rules.js'
import { PERMILLE } from './permille.js'
import type { StationBuildingState, StationState } from './state.js'

const PERMILLE_PER_UNIT = 1000

/**
 * The start pass uses this factor. The `station_factor` step of the same instant then fixes the
 * real duration.
 */
export const FULL_STATION_PERMILLE = PERMILLE

/** `storage_full` wins when both hold (ADR-0006, section 5). */
export const FACTORY_BLOCKED_REASONS = ['storage_full', 'missing_inputs'] as const

export type FactoryBlockedReason = (typeof FACTORY_BLOCKED_REASONS)[number]

export interface FactoryCycle {
  readonly startedAt: number
  /** At least 1. */
  readonly durationMs: number
  readonly outputPermille: number
}

interface FactoryJobFields {
  readonly blueprintId: string
  /** `null` for a continuous job. */
  readonly targetCycles: number | null
  readonly cyclesCompleted: number
  /**
   * In thousandths of a unit, from 0 to 999, by resource key (ADR-0006, section 3). No zero entry
   * is stored, so equal jobs have equal maps.
   */
  readonly outputRemainders: ReadonlyMap<string, number>
}

/**
 * A job that waits for the start pass. It exists only inside one instant: a stored state never
 * holds one.
 */
export interface PendingFactoryJob extends FactoryJobFields {
  readonly status: 'pending'
}

interface RunningFactoryJob extends FactoryJobFields {
  readonly status: 'running'
  readonly cycle: FactoryCycle
}

/** It tries again at every later instant of the station. */
interface BlockedFactoryJob extends FactoryJobFields {
  readonly status: 'blocked'
  readonly blockedReason: FactoryBlockedReason
}

/** A batch job that ran all its cycles. It stays until the player replaces or clears it. */
interface CompletedFactoryJob extends FactoryJobFields {
  readonly status: 'completed'
}

export type FactoryJob =
  PendingFactoryJob | RunningFactoryJob | BlockedFactoryJob | CompletedFactoryJob

export type FactoryJobStatus = FactoryJob['status']

const MS_PER_SEC_PER_PERMILLE = 1000 * PERMILLE

/**
 * `ceil(base_duration_sec * 1000 * 1000 / (speed * station_permille))` milliseconds (ADR-0006,
 * section 2).
 */
export function factoryCycleDurationMs(
  baseDurationSec: number,
  speed: number,
  stationPermille: number,
): number {
  return Math.max(
    1,
    Math.ceil((baseDurationSec * MS_PER_SEC_PER_PERMILLE) / (speed * stationPermille)),
  )
}

/** `round(1000 * efficiency)` */
export function factoryOutputPermille(efficiency: number): number {
  return Math.round(PERMILLE_PER_UNIT * efficiency)
}

export function factoryCycleParameters(
  blueprint: FactoryBlueprint,
  building: FactoryBuildingRules,
  level: number,
  stationPermille: number,
): Omit<FactoryCycle, 'startedAt'> {
  return {
    durationMs: factoryCycleDurationMs(
      blueprint.baseDurationSec,
      evaluateStat(building.speed, level),
      stationPermille,
    ),
    outputPermille: factoryOutputPermille(
      building.efficiency === null ? 1 : evaluateStat(building.efficiency, level),
    ),
  }
}

/**
 * The units an output line adds at the end of a cycle, and its new remainder (ADR-0006, section 3).
 */
export function cycleOutput(
  amount: number,
  outputPermille: number,
  remainder: number,
): { readonly added: number; readonly remainder: number } {
  const total = amount * outputPermille + remainder
  return {
    added: Math.floor(total / PERMILLE_PER_UNIT),
    remainder: total % PERMILLE_PER_UNIT,
  }
}

/**
 * `null` when the next cycle can start. The start pass and its fast path on `FactoryFloor` both
 * call it.
 */
export function factoryStartBlocker<Line extends { readonly amount: number }>(
  inputs: readonly Line[],
  held: (line: Line) => number,
  overCapacity: boolean,
): FactoryBlockedReason | null {
  if (overCapacity) {
    return 'storage_full'
  }
  for (const input of inputs) {
    if (held(input) < input.amount) {
      return 'missing_inputs'
    }
  }
  return null
}

function invalidJob(building: StationBuildingState, message: string): DomainError {
  return new DomainError(
    'invalid_station_state',
    `the factory job of building ${building.id} ${message}`,
  )
}

function isWholeAtLeast(value: number, min: number): boolean {
  return Number.isSafeInteger(value) && value >= min
}

/** Only the invariants that hold without the game config. */
export function assertFactoryJob(building: StationBuildingState, job: FactoryJob): void {
  if (job.blueprintId.length === 0) {
    throw invalidJob(building, 'has no blueprint id')
  }
  if (!isWholeAtLeast(job.cyclesCompleted, 0)) {
    throw invalidJob(building, `has ${job.cyclesCompleted} completed cycles`)
  }
  if (job.targetCycles !== null && !isWholeAtLeast(job.targetCycles, 1)) {
    throw invalidJob(building, `has a target of ${job.targetCycles} cycles`)
  }
  for (const [resourceKey, remainder] of job.outputRemainders) {
    if (!Number.isInteger(remainder) || remainder < 0 || remainder >= PERMILLE_PER_UNIT) {
      throw invalidJob(building, `has a remainder of ${remainder} thousandths of ${resourceKey}`)
    }
  }

  switch (job.status) {
    case 'pending':
      throw invalidJob(building, 'has not been through the start pass')
    case 'completed':
      if (job.targetCycles === null || job.cyclesCompleted !== job.targetCycles) {
        throw invalidJob(building, 'is completed before reaching its target')
      }
      return
    case 'running':
    case 'blocked':
      if (job.targetCycles !== null && job.cyclesCompleted >= job.targetCycles) {
        throw invalidJob(building, `is ${job.status} after reaching its target`)
      }
      break
  }

  if (job.status === 'blocked') {
    if (!(FACTORY_BLOCKED_REASONS as readonly string[]).includes(job.blockedReason)) {
      throw invalidJob(building, `is blocked for an unknown reason ${String(job.blockedReason)}`)
    }
    return
  }
  const { startedAt, durationMs, outputPermille } = job.cycle
  if (!Number.isSafeInteger(startedAt)) {
    throw invalidJob(building, `has a cycle that starts at ${startedAt}`)
  }
  if (!isWholeAtLeast(durationMs, 1) || !Number.isSafeInteger(startedAt + durationMs)) {
    throw invalidJob(building, `has a cycle of ${durationMs} ms`)
  }
  if (!isWholeAtLeast(outputPermille, 0)) {
    throw invalidJob(building, `has a cycle with an output of ${outputPermille} permille`)
  }
}

function isRunnable(building: StationBuildingState, job: FactoryJob, rules: StationRules): boolean {
  return (
    rules.blueprints.get(job.blueprintId)?.buildingType === building.buildingType &&
    rules.factoryBuildings.has(building.buildingType)
  )
}

/**
 * Removes the jobs whose blueprint left the config or moved to another building type. The settle
 * calls it on every loaded state, so the simulation never meets such a job. The inputs of its
 * running cycle are lost, since the recipe is gone.
 */
export function removeUnrunnableFactoryJobs(
  state: StationState,
  rules: StationRules,
): StationState {
  if (
    state.buildings.every(
      (building) => building.job === null || isRunnable(building, building.job, rules),
    )
  ) {
    return state
  }
  return {
    ...state,
    buildings: state.buildings.map((building) =>
      building.job === null || isRunnable(building, building.job, rules)
        ? building
        : { ...building, job: null },
    ),
  }
}

/** Throws when the config cannot run the job: the state skipped {@link removeUnrunnableFactoryJobs}. */
export function factoryJobRules(
  building: StationBuildingState,
  job: FactoryJob,
  rules: StationRules,
): { readonly blueprint: FactoryBlueprint; readonly buildingRules: FactoryBuildingRules } {
  const blueprint = rules.blueprints.get(job.blueprintId)
  const buildingRules = rules.factoryBuildings.get(building.buildingType)
  if (
    blueprint === undefined ||
    buildingRules === undefined ||
    blueprint.buildingType !== building.buildingType
  ) {
    throw invalidJob(
      building,
      `runs blueprint ${job.blueprintId}, which the config does not run in a ${building.buildingType}`,
    )
  }
  return { blueprint, buildingRules }
}
