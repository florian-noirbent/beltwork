import type { FactoryBlockedReason, FactoryCycle, FactoryJob } from '../station/factory.js'
import type { StationBuildingState } from '../station/state.js'

interface TestJobOptions {
  /** `null` (the default) for a continuous job. */
  readonly targetCycles?: number | null
  readonly cyclesCompleted?: number
  readonly outputRemainders?: ReadonlyMap<string, number>
}

function fields(blueprintId: string, options: TestJobOptions) {
  return {
    blueprintId,
    targetCycles: options.targetCycles ?? null,
    cyclesCompleted: options.cyclesCompleted ?? 0,
    outputRemainders: options.outputRemainders ?? new Map<string, number>(),
  }
}

/** Just placed by a command, before the start pass. */
export function pendingJob(blueprintId: string, options: TestJobOptions = {}): FactoryJob {
  return { ...fields(blueprintId, options), status: 'pending' }
}

export function runningJob(
  blueprintId: string,
  cycle: FactoryCycle,
  options: TestJobOptions = {},
): FactoryJob {
  return { ...fields(blueprintId, options), status: 'running', cycle }
}

/** On missing inputs unless `blockedReason` says otherwise. */
export function blockedJob(
  blueprintId: string,
  options: TestJobOptions = {},
  blockedReason: FactoryBlockedReason = 'missing_inputs',
): FactoryJob {
  return { ...fields(blueprintId, options), status: 'blocked', blockedReason }
}

export function factoryBuilding(
  buildingType: 'refinery' | 'assembler',
  slotIndex: number,
  level: number,
  job: FactoryJob | null,
): StationBuildingState {
  return { id: `b-${buildingType}`, buildingType, slotIndex, level, upgrade: null, job }
}

/** A building that runs no job. Its id is `b-<buildingType>`. */
export function stationBuilding(
  buildingType: string,
  slotIndex: number,
  level = 1,
): StationBuildingState {
  return { id: `b-${buildingType}`, buildingType, slotIndex, level, upgrade: null, job: null }
}

/** Under `testStationRules`, 60 m3 plus 40 m3 per level above 1. */
export function storageBuilding(slotIndex: number, level = 1): StationBuildingState {
  return stationBuilding('storage', slotIndex, level)
}

export function completedJob(
  blueprintId: string,
  targetCycles: number,
  outputRemainders: ReadonlyMap<string, number> = new Map(),
): FactoryJob {
  return {
    ...fields(blueprintId, { targetCycles, cyclesCompleted: targetCycles, outputRemainders }),
    status: 'completed',
  }
}
