import { addQuantities, toQuantity, ZERO_QUANTITY, type Quantity } from '../quantity.js'
import { factoryJobRules, type PendingFactoryJob } from './factory.js'
import type { StationRules } from './rules.js'
import type { StationBuildingState, StationInventory, StationState } from './state.js'

/**
 * What a player orders when starting a job (ADR-0006, section 4): a blueprint, run continuously
 * or for a number of cycles.
 */
export interface FactoryJobOrder {
  /** Blueprint id in `blueprints.json`. */
  readonly blueprintId: string
  /**
   * Number of cycles of a batch job, a whole number from 1 to `StationRules.maxBatchCycles`, or
   * `null` for a continuous job.
   */
  readonly targetCycles: number | null
}

/** Why a start is refused. A start is never refused for missing inputs (ADR-0006, section 7). */
export type FactoryJobStartRefusal =
  /** The station has no building with this id. */
  | { readonly code: 'building_not_found' }
  /** The config has no blueprint with this id. */
  | { readonly code: 'blueprint_not_found' }
  /** The blueprint runs in another building type, or the building runs no blueprint. */
  | { readonly code: 'blueprint_not_runnable_in_building' }
  /** The building is under construction, at level 0 (`P2-02`): it cannot hold a job. */
  | { readonly code: 'building_under_construction' }
  /** The building's level is below the blueprint's `building_level_min`. */
  | { readonly code: 'building_level_too_low' }
  /** The batch target is not a whole number from 1 to `StationRules.maxBatchCycles`. */
  | { readonly code: 'invalid_batch_count' }

/** Why a stop is refused. */
export type FactoryJobStopRefusal =
  /** The station has no building with this id. */
  | { readonly code: 'building_not_found' }
  /** The building has no job to stop. */
  | { readonly code: 'factory_job_not_found' }

/** A changed station, or why the command is refused. */
export type FactoryJobCommandResult<Refusal> =
  | { readonly ok: true; readonly state: StationState }
  | { readonly ok: false; readonly refusal: Refusal }

/**
 * Starts a job in a factory building (`PUT .../production`, ADR-0006, section 7). The building
 * must be one of the station's, built (at level 1 or more), of the type that runs the blueprint,
 * and at no less than the blueprint's `building_level_min`; a running upgrade does not matter, since
 * the building keeps its level until the upgrade completes. A batch target must lie from 1 to
 * `rules.maxBatchCycles`.
 *
 * Any job the building has is replaced as if it were stopped first ({@link stopFactoryJob}): the
 * inputs of its running cycle come back, and its remainders are dropped. The new job is placed as
 * `pending`, with no completed cycle and no remainder. The caller then runs the start pass
 * (`runStartPass`), which starts its first cycle or blocks it: a start is never refused for
 * missing inputs.
 *
 * @example
 * const started = startFactoryJob(settled, 'b-refinery', { blueprintId: 'refine_metal_plates', targetCycles: null }, rules)
 * if (started.ok) {
 *   const { state } = runStartPass(started.state, rules) // the refinery job is running or blocked
 * }
 *
 * @param state The station, settled to the command's instant.
 * @param buildingId The factory building.
 * @param order Blueprint and batch target.
 * @param rules The station rules. The state's jobs must all be runnable under them
 *   (`removeUnrunnableFactoryJobs`).
 * @returns The station with the pending job, or the refusal.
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
  return { ok: true, state: replaceJob(state, building, job, rules) }
}

/**
 * Stops the job of a building (`DELETE .../production`, ADR-0006, section 7): the job is removed.
 * If a cycle was running, its inputs are returned to the inventory in full and its outputs are not
 * produced. The remainders are dropped. Stopping a `blocked` job only removes it, and stopping a
 * `completed` one only clears it.
 *
 * The inputs that come back may let another blocked job start, so the caller then runs the start
 * pass (`runStartPass`), like after every command.
 *
 * @param state The station, settled to the command's instant.
 * @param buildingId The factory building.
 * @param rules The station rules, for the inputs of a running cycle. The state's jobs must all be
 *   runnable under them (`removeUnrunnableFactoryJobs`).
 * @returns The station without the job, or the refusal.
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
  return { ok: true, state: replaceJob(state, building, null, rules) }
}

function refuse<Code extends string>(code: Code) {
  return { ok: false, refusal: { code } } as const
}

/**
 * Gives a building a new job, or none, after stopping the one it has: the inputs of a running
 * cycle go back to the inventory.
 */
function replaceJob(
  state: StationState,
  building: StationBuildingState,
  job: PendingFactoryJob | null,
  rules: StationRules,
): StationState {
  return {
    ...state,
    inventory: withRunningCycleInputsReturned(state.inventory, building, rules),
    buildings: state.buildings.map((candidate) =>
      candidate.id === building.id ? { ...candidate, job } : candidate,
    ),
  }
}

/** The inventory with the inputs of the building's running cycle added back, if it runs one. */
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
