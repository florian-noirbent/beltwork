import type { FactoryCycle, FactoryJob } from '../station/factory.js'
import type { StationBuildingState } from '../station/state.js'

/** Optional fields of a test job. */
export interface TestJobOptions {
  /** Cycles of a batch job, or `null` (the default) for a continuous job. */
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

/** A job that a command has just placed, before the start pass. */
export function pendingJob(blueprintId: string, options: TestJobOptions = {}): FactoryJob {
  return { ...fields(blueprintId, options), status: 'pending' }
}

/** A job running the given cycle. */
export function runningJob(
  blueprintId: string,
  cycle: FactoryCycle,
  options: TestJobOptions = {},
): FactoryJob {
  return { ...fields(blueprintId, options), status: 'running', cycle }
}

/** A job blocked on missing inputs. */
export function blockedJob(blueprintId: string, options: TestJobOptions = {}): FactoryJob {
  return { ...fields(blueprintId, options), status: 'blocked', blockedReason: 'missing_inputs' }
}

/** A factory building of a test station. */
export function factoryBuilding(
  buildingType: 'refinery' | 'assembler',
  slotIndex: number,
  level: number,
  job: FactoryJob | null,
): StationBuildingState {
  return { id: `b-${buildingType}`, buildingType, slotIndex, level, upgrade: null, job }
}

/** A batch job that ran all its cycles. */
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
