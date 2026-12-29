import { addQuantities, toQuantity, ZERO_QUANTITY, type Quantity } from '../quantity.js'
import { factoryJobRules, type PendingFactoryJob } from './factory.js'
import type { StationRules } from './rules.js'
import type { StationBuildingState, StationInventory, StationState } from './state.js'

export interface FactoryJobOrder {
  readonly blueprintId: string
  /** From 1 to `StationRules.maxBatchCycles`, or `null` for a continuous job. */
  readonly targetCycles: number | null
}

/** A start is never refused for missing inputs (ADR-0006, section 7). */
export type FactoryJobStartRefusal =
  | { readonly code: 'building_not_found' }
  | { readonly code: 'blueprint_not_found' }
  /** The blueprint runs in another building type. */
  | { readonly code: 'blueprint_not_runnable_in_building' }
  /** A building at level 0 cannot hold a job. */
  | { readonly code: 'building_under_construction' }
  /** The building's level is below the blueprint's `building_level_min`. */
  | { readonly code: 'building_level_too_low' }
  /** The building's job runs or is blocked. The player stops it first. */
  | { readonly code: 'factory_job_active' }
  | { readonly code: 'invalid_batch_count' }

export type FactoryJobStopRefusal =
  { readonly code: 'building_not_found' } | { readonly code: 'factory_job_not_found' }

type FactoryJobCommandResult<Refusal> =
  | { readonly ok: true; readonly state: StationState }
  | { readonly ok: false; readonly refusal: Refusal }

/**
 * Places a new job as `pending` (ADR-0006, section 7), in place of a completed one. The caller then
 * runs the start pass, which starts the first cycle or blocks it.
 */
export function startFactoryJob(
  state: StationState,
  buildingId: string,
  order: FactoryJobOrder,
  rules: StationRules,
): FactoryJobCommandResult<FactoryJobStartRefusal> {
  const building = state.buildings.find((candidate) => candidate.id === buildingId)
  if (building === undefined) {
    return refuse('building_not_found')
  }
  const blueprint = rules.blueprints.get(order.blueprintId)
  if (blueprint === undefined) {
    return refuse('blueprint_not_found')
  }
  if (
    blueprint.buildingType !== building.buildingType ||
    !rules.factoryBuildings.has(building.buildingType)
  ) {
    return refuse('blueprint_not_runnable_in_building')
  }
  if (building.level === 0) {
    return refuse('building_under_construction')
  }
  if (building.level < blueprint.minBuildingLevel) {
    return refuse('building_level_too_low')
  }
  if (building.job !== null && building.job.status !== 'completed') {
    return refuse('factory_job_active')
  }
  if (
    order.targetCycles !== null &&
    (!Number.isSafeInteger(order.targetCycles) ||
      order.targetCycles < 1 ||
      order.targetCycles > rules.maxBatchCycles)
  ) {
    return refuse('invalid_batch_count')
  }

  const job: PendingFactoryJob = {
    status: 'pending',
    blueprintId: blueprint.id,
    targetCycles: order.targetCycles,
    cyclesCompleted: 0,
    outputRemainders: new Map(),
  }
  return { ok: true, state: withJob(state, building, job) }
}

/**
 * Removes the job of a building (ADR-0006, section 7). The inputs of a running cycle come back in
 * full, and the remainders are dropped. The caller then runs the start pass, since the inputs may
 * let another job start.
 */
export function stopFactoryJob(
  state: StationState,
  buildingId: string,
  rules: StationRules,
): FactoryJobCommandResult<FactoryJobStopRefusal> {
  const building = state.buildings.find((candidate) => candidate.id === buildingId)
  if (building === undefined) {
    return refuse('building_not_found')
  }
  if (building.job === null) {
    return refuse('factory_job_not_found')
  }
  const inventory = withRunningCycleInputsReturned(state.inventory, building, rules)
  return { ok: true, state: { ...withJob(state, building, null), inventory } }
}

function refuse<Code extends string>(code: Code) {
  return { ok: false, refusal: { code } } as const
}

function withJob(
  state: StationState,
  building: StationBuildingState,
  job: PendingFactoryJob | null,
): StationState {
  return {
    ...state,
    buildings: state.buildings.map((candidate) =>
      candidate.id === building.id ? { ...candidate, job } : candidate,
    ),
  }
}

function withRunningCycleInputsReturned(
  inventory: StationInventory,
  building: StationBuildingState,
  rules: StationRules,
): StationInventory {
  const job = building.job
  if (job?.status !== 'running') {
    return inventory
  }
  const { blueprint } = factoryJobRules(building, job, rules)
  const returned = new Map<string, Quantity>(inventory)
  for (const input of blueprint.inputs) {
    const held = returned.get(input.resourceKey) ?? ZERO_QUANTITY
    returned.set(input.resourceKey, addQuantities(held, toQuantity(input.amount)))
  }
  return returned
}
