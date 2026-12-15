import { evaluateStat } from '../buildings/level-scaling.js'
import { DomainError } from '../errors.js'
import type { FactoryBlueprint, FactoryBuildingRules, StationRules } from './rules.js'
import { PERMILLE } from './permille.js'
import type { StationBuildingState, StationState } from './state.js'

/** Thousandths in one unit: the scale of the output efficiency and of the remainders. */
export const PERMILLE_PER_UNIT = 1000

/**
 * The station efficiency factor of full speed, in whole thousandths (ADR-0007, section 7). The start
 * pass gives a cycle that it starts the duration at this factor, and step `station_factor` of the
 * same instant (`terms/station-factor.ts`) then fixes the duration at the station's factor.
 */
export const FULL_STATION_PERMILLE = PERMILLE

/**
 * Why a job cannot start its next cycle (ADR-0006, section 5). When both hold, the reason is
 * `storage_full`.
 *
 * - `storage_full`: the station is over capacity: its storage use is above its storage capacity
 *   (ADR-0007, section 8, `isStationOverCapacity`).
 * - `missing_inputs`: the inventory lacks at least one input of one cycle.
 */
export const FACTORY_BLOCKED_REASONS = ['storage_full', 'missing_inputs'] as const

/** A reason from `FACTORY_BLOCKED_REASONS`. */
export type FactoryBlockedReason = (typeof FACTORY_BLOCKED_REASONS)[number]

/**
 * The cycle a job is running. Everything that decides it is fixed when it starts (ADR-0006,
 * section 1), and its inputs are already taken.
 */
export interface FactoryCycle {
  /** Instant the cycle started, in whole milliseconds since the epoch. */
  readonly startedAt: number
  /** Duration of the cycle in whole milliseconds, at least 1. It ends at `startedAt + durationMs`. */
  readonly durationMs: number
  /** Output efficiency of the cycle in whole thousandths (`1000` for an efficiency of 1). */
  readonly outputPermille: number
}

/** What every job stores, whatever its status. */
interface FactoryJobFields {
  /** Blueprint id in `blueprints.json`. */
  readonly blueprintId: string
  /** Number of cycles of a batch job, a whole number of at least 1, or `null` for a continuous job. */
  readonly targetCycles: number | null
  /** Cycles the job has completed, a whole number of at least 0. */
  readonly cyclesCompleted: number
  /**
   * The remainder of each output line in thousandths of a unit, from 0 to 999, by resource key
   * (ADR-0006, section 3). A line without an entry has a remainder of 0. The simulation writes no
   * zero entry, so two jobs that produced the same have equal maps.
   */
  readonly outputRemainders: ReadonlyMap<string, number>
}

/**
 * A job whose next step is the start pass: a job that a command has just placed, or one whose cycle
 * ended at the instant being applied. It lives only inside one instant, between the steps of
 * ADR-0006, section 6: the start pass turns it into `running` or `blocked`, so a stored state never
 * holds one, and `assertStationState` refuses it.
 */
export interface PendingFactoryJob extends FactoryJobFields {
  readonly status: 'pending'
}

/** A job with a cycle in progress. */
export interface RunningFactoryJob extends FactoryJobFields {
  readonly status: 'running'
  readonly cycle: FactoryCycle
}

/** A job whose next cycle cannot start. It tries again at every later instant of the station. */
export interface BlockedFactoryJob extends FactoryJobFields {
  readonly status: 'blocked'
  readonly blockedReason: FactoryBlockedReason
}

/**
 * A batch job that ran all its cycles. It stays until the player replaces or clears it. The
 * simulation drops its remainders when it completes (ADR-0006, section 3).
 */
export interface CompletedFactoryJob extends FactoryJobFields {
  readonly status: 'completed'
}

/**
 * The one job of a factory building (ADR-0006, sections 1 and 5): one blueprint run in cycles,
 * continuously or for `targetCycles` cycles.
 */
export type FactoryJob =
  PendingFactoryJob | RunningFactoryJob | BlockedFactoryJob | CompletedFactoryJob

/** A status of a factory job. */
export type FactoryJobStatus = FactoryJob['status']

/** Milliseconds in one second, times the thousandths of the station factor. */
const MS_PER_SEC_PER_PERMILLE = 1000 * PERMILLE

/**
 * Duration of a cycle (ADR-0006, section 2, with the factor of ADR-0007, section 7):
 * `ceil(base_duration_sec * 1000 * 1000 / (speed * station_permille))` milliseconds. Rounding up
 * never makes a cycle shorter than the formula.
 *
 * @example
 * factoryCycleDurationMs(60, 1.12 ** 2, 1000) // 47_832, a refinery at level 3 at full speed
 * factoryCycleDurationMs(60, 1, 720) // 83_334, row a of example 1 of ADR-0007
 *
 * @param baseDurationSec The blueprint's `base_duration_sec`, above zero.
 * @param speed The building's speed stat at the cycle's level, above zero.
 * @param stationPermille The station efficiency factor in whole thousandths, above zero.
 * @returns Whole milliseconds, at least 1.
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

/**
 * Output efficiency of a cycle in whole thousandths (ADR-0006, section 3):
 * `round(1000 * efficiency)`.
 *
 * @example
 * factoryOutputPermille(1.02 ** 2) // 1040, a refinery at level 3
 *
 * @param efficiency The building's efficiency stat at the cycle's level, or 1.
 * @returns Whole thousandths.
 */
export function factoryOutputPermille(efficiency: number): number {
  return Math.round(PERMILLE_PER_UNIT * efficiency)
}

/**
 * The duration and output efficiency of a cycle of a blueprint in a building at a level, at a
 * station efficiency factor.
 *
 * @example
 * factoryCycleParameters(metalPlating, refinery, 3, FULL_STATION_PERMILLE)
 * // { durationMs: 47_832, outputPermille: 1040 }
 *
 * @param blueprint The blueprint.
 * @param building The stats of the building type that runs it.
 * @param level The building's level at the cycle start.
 * @param stationPermille The station efficiency factor at the cycle start, in whole thousandths.
 * @returns The fields of a cycle, without its start.
 */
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
 * The units one output line adds at the end of a cycle, and its new remainder (ADR-0006, section
 * 3). All of it is integer arithmetic, so it is exact however a run of cycles is split.
 *
 * @example
 * cycleOutput(6, 1040, 960) // { added: 7, remainder: 200 }
 *
 * @param amount The line's whole units per cycle.
 * @param outputPermille The cycle's output efficiency in thousandths.
 * @param remainder The line's remainder before the cycle, from 0 to 999.
 * @returns The whole units added and the remainder after the cycle.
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
 * Why the next cycle of a job cannot start, or `null` when it can (ADR-0006, section 5): the
 * station is over capacity (`storage_full`, ADR-0007, section 8), or it lacks an input
 * (`missing_inputs`). When both hold, the reason is `storage_full`. The start pass on a state and
 * its fast path on `FactoryFloor` both call it.
 *
 * @example
 * factoryStartBlocker(
 *   blueprint.inputs,
 *   (line) => inventory.get(line.resourceKey) ?? 0,
 *   isStationOverCapacity(state, rules),
 * )
 *
 * @param inputs The input lines of the blueprint, in any form that carries the amount.
 * @param held The amount the station holds of a line's resource, 0 when it has none.
 * @param overCapacity Whether the station is over capacity at the job's turn in the start pass.
 * @returns The reason, or `null`.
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

/**
 * Checks the invariants of a building's job that hold without the game config. `assertStationState`
 * calls it for every building with a job.
 *
 * @param building A building with a job.
 * @param job The building's job.
 * @throws DomainError `invalid_station_state` naming the first invariant that does not hold.
 */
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

/**
 * Whether the game config can run a building's job: the blueprint exists and runs in a building of
 * this type.
 */
function isRunnable(building: StationBuildingState, job: FactoryJob, rules: StationRules): boolean {
  return (
    rules.blueprints.get(job.blueprintId)?.buildingType === building.buildingType &&
    rules.factoryBuildings.has(building.buildingType)
  )
}

/**
 * Removes every job that the game config cannot run any more: its blueprint was removed from
 * `blueprints.json`, or now runs in another building type (ADR-0006, Known gaps). The inputs of a
 * running cycle of such a job are lost, because the job does not store them and the recipe is
 * gone. The settle use case of the API (`apps/api/src/application/settle-station.ts`) calls it on
 * every state it loads before it simulates the state (roadmap item `P3-03`), so the simulation
 * never meets such a job.
 *
 * @param state A station.
 * @param rules The station rules of the current config.
 * @returns The station without those jobs, or `state` itself when every job can run.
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

/**
 * The blueprint and building stats of a job, for the simulation.
 *
 * @throws DomainError `invalid_station_state` when the config cannot run the job: the state was not
 * passed through {@link removeUnrunnableFactoryJobs} when it was loaded.
 */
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
