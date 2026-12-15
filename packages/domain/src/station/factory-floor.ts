import { toQuantity, type Quantity } from '../quantity.js'
import {
  cycleOutput,
  factoryCycleParameters,
  factoryJobRules,
  factoryStartBlocker,
  type FactoryBlockedReason,
  type FactoryCycle,
  type FactoryJob,
} from './factory.js'
import type { FactoryBlueprint, FactoryBuildingRules, RecipeLine, StationRules } from './rules.js'
import type { StationBuildingState, StationState } from './state.js'
import { exceedsCapacity, storageCapacityCm3, unitVolumeCm3, type StorageRules } from './storage.js'

/** A recipe line with its resource replaced by the resource's index on the floor. */
interface FloorLine {
  readonly resource: number
  readonly amount: number
}

/**
 * The working copy of one job. Only the floor changes it. The cycle is held in plain numbers, and
 * `cycleEnd` is `null` when no cycle runs.
 */
interface FloorJob {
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
  cycleEnd: number | null
  cyclesCompleted: number
  /** Remainder of each output line, in the order of `blueprint.outputs`. */
  readonly remainders: number[]
  /** Duration and output efficiency of a cycle at the building's level, computed once. */
  cycleParameters: Omit<FactoryCycle, 'startedAt'> | null
  changed: boolean
}

/**
 * A mutable working copy of the factories of a station: their jobs and the inventory. The factory
 * terms open one, apply the steps of ADR-0006, section 6 that are theirs at one instant, and turn it
 * back into a state, so the per-instant path and the fast path of `factoryCycleEndTerm.skipAhead`
 * run the same code. Jobs are kept in ascending slot order, the order of the start pass.
 *
 * The inventory is held as an array of amounts indexed by resource, and each job's recipe lines
 * point into it, so a run of thousands of cycles does no map lookup and builds no state per cycle.
 * The floor also knows the storage capacity of the station and the volume of each resource, so the
 * start pass checks the capacity on the amounts it holds (ADR-0007, section 8). The capacity
 * depends only on building levels, which no factory step changes, so it is computed once when the
 * floor opens.
 *
 * Nothing outside the factory terms holds a floor, so its mutability never leaks: a rule still
 * returns a new `StationState` and never changes one in place.
 */
export class FactoryFloor {
  private readonly jobs: FloorJob[] = []
  /** Resource key of each index. The keys of the inventory come first, in their order. */
  private readonly resourceKeys: string[] = []
  private readonly indexByKey = new Map<string, number>()
  /** Amount of each resource. A resource the station has no row for holds 0. */
  private readonly amounts: number[] = []
  /** Volume of one unit of each resource, in whole cm3. */
  private readonly volumesCm3: number[] = []
  /** Storage capacity of the station, in whole cm3. */
  private readonly capacityCm3: number
  /**
   * Storage use of the amounts in cm3, kept up to date by every change of an amount so that a check
   * costs one comparison. It is `null` once a sum or a change leaves the safe integer range, where
   * it could no longer be exact; every check then sums the amounts again (`exceedsCapacity`).
   */
  private useCm3: number | null = 0
  /** Whether the station has a row for each resource. */
  private readonly present: boolean[] = []
  /** Resources without a row that the floor added, in the order it added them. */
  private readonly added: number[] = []
  private inventoryChanged = false
  private readonly storage: StorageRules

  private constructor(
    private readonly state: StationState,
    rules: StationRules,
  ) {
    this.storage = rules.storage
    this.capacityCm3 = storageCapacityCm3(state.buildings, rules.storage)
    for (const [resourceKey, amount] of state.inventory) {
      const resource = this.indexOf(resourceKey, amount, true)
      this.trackUse(amount * (this.volumesCm3[resource] ?? 0))
    }
    for (const building of state.buildings) {
      if (building.job !== null) {
        this.jobs.push(this.floorJob(building, building.job, rules))
      }
    }
  }

  /**
   * Opens a floor on a station.
   *
   * @param state The station.
   * @param rules The station rules.
   * @returns A working copy of its jobs and inventory.
   * @throws DomainError `invalid_station_state` when the config cannot run a job.
   */
  static open(state: StationState, rules: StationRules): FactoryFloor {
    return new FactoryFloor(state, rules)
  }

  /** The earliest end of a running cycle, or `null` when no cycle runs. */
  nextCycleEnd(): number | null {
    let earliest: number | null = null
    for (const job of this.jobs) {
      if (job.cycleEnd !== null && (earliest === null || job.cycleEnd < earliest)) {
        earliest = job.cycleEnd
      }
    }
    return earliest
  }

  /**
   * Step 2 of an instant for the factories: every cycle that ends at or before `at` adds its
   * outputs, with the remainder of each line, and counts as completed. A batch job that reaches its
   * target becomes `completed` and drops its remainders (ADR-0006, section 3), and any other job is
   * `pending` until the start pass.
   *
   * @param at The instant being applied.
   */
  completeCyclesAt(at: number): void {
    for (const job of this.jobs) {
      if (job.cycleEnd === null || job.cycleEnd > at) {
        continue
      }
      job.outputs.forEach((output, line) => {
        const { added, remainder } = cycleOutput(
          output.amount,
          job.cycleOutputPermille,
          job.remainders[line] ?? 0,
        )
        job.remainders[line] = remainder
        this.add(output.resource, added)
      })
      job.cyclesCompleted += 1
      job.cycleEnd = null
      if (job.original.targetCycles !== null && job.cyclesCompleted >= job.original.targetCycles) {
        job.status = 'completed'
        job.remainders.fill(0)
      } else {
        job.status = 'pending'
      }
      job.changed = true
    }
  }

  /**
   * Step 3 of an instant, the start pass: every job that is `pending` or `blocked` tries to start a
   * cycle at `at`, in ascending slot order. A job does not start while the station is over
   * capacity (`storage_full`) or lacks an input (`missing_inputs`). A start takes all inputs of one
   * cycle at once, so an earlier building can leave too little for a later one. A job that cannot
   * start is `blocked` with its reason.
   *
   * ADR-0007 checks the capacity at each job's turn. The floor checks it once, at the first job
   * that tries to start, which gives the same answer: a start only takes units, so it never brings
   * a station over capacity, and no job starts while the station is over capacity, so nothing
   * changes the use before a later turn.
   *
   * @param at The instant being applied.
   */
  startPass(at: number): void {
    let overCapacity: boolean | null = null
    for (const job of this.jobs) {
      if (job.status !== 'pending' && job.status !== 'blocked') {
        continue
      }
      overCapacity ??= this.isOverCapacity()
      const reason = factoryStartBlocker(job.inputs, this.held, overCapacity)
      if (reason === null) {
        for (const input of job.inputs) {
          this.add(input.resource, -input.amount)
        }
        job.cycleParameters ??= factoryCycleParameters(
          job.blueprint,
          job.buildingRules,
          job.building.level,
        )
        job.cycleStartedAt = at
        job.cycleDurationMs = job.cycleParameters.durationMs
        job.cycleOutputPermille = job.cycleParameters.outputPermille
        job.cycleEnd = at + job.cycleDurationMs
        job.status = 'running'
        job.blockedReason = null
        job.changed = true
      } else if (job.status !== 'blocked' || job.blockedReason !== reason) {
        job.status = 'blocked'
        job.blockedReason = reason
        job.changed = true
      }
    }
  }

  /**
   * The station with the jobs and the inventory of the floor.
   *
   * @returns `state` itself when nothing changed, otherwise a new state that shares every building
   * and every value that did not change. `lastSimulatedAt` is the one of the state the floor was
   * opened on. The inventory keeps the order of its rows, and the rows the floor added follow in
   * the order it added them.
   * @throws DomainError `invalid_quantity` when an amount leaves the safe integer range.
   */
  toState(): StationState {
    const changedJobs = new Map<string, FactoryJob>()
    for (const job of this.jobs) {
      if (job.changed) {
        changedJobs.set(job.building.id, this.jobFromFloor(job))
      }
    }
    if (changedJobs.size === 0 && !this.inventoryChanged) {
      return this.state
    }
    const buildings =
      changedJobs.size === 0
        ? this.state.buildings
        : this.state.buildings.map((building) => {
            const job = changedJobs.get(building.id)
            return job === undefined ? building : { ...building, job }
          })
    return {
      ...this.state,
      buildings,
      inventory: this.inventoryChanged ? this.inventory() : this.state.inventory,
    }
  }

  /** The index of a resource, which it gets the first time the floor meets it. */
  private indexOf(resourceKey: string, amount = 0, present = false): number {
    const known = this.indexByKey.get(resourceKey)
    if (known !== undefined) {
      return known
    }
    const index = this.resourceKeys.length
    this.indexByKey.set(resourceKey, index)
    this.resourceKeys.push(resourceKey)
    this.amounts.push(amount)
    this.volumesCm3.push(unitVolumeCm3(resourceKey, this.storage))
    this.present.push(present)
    return index
  }

  private floorLines(lines: readonly RecipeLine[]): FloorLine[] {
    return lines.map((line) => ({ resource: this.indexOf(line.resourceKey), amount: line.amount }))
  }

  private floorJob(building: StationBuildingState, job: FactoryJob, rules: StationRules): FloorJob {
    const { blueprint, buildingRules } = factoryJobRules(building, job, rules)
    const cycle = job.status === 'running' ? job.cycle : null
    return {
      building,
      blueprint,
      buildingRules,
      original: job,
      inputs: this.floorLines(blueprint.inputs),
      outputs: this.floorLines(blueprint.outputs),
      status: job.status,
      blockedReason: job.status === 'blocked' ? job.blockedReason : null,
      cycleStartedAt: cycle?.startedAt ?? 0,
      cycleDurationMs: cycle?.durationMs ?? 0,
      cycleOutputPermille: cycle?.outputPermille ?? 0,
      cycleEnd: cycle === null ? null : cycle.startedAt + cycle.durationMs,
      cyclesCompleted: job.cyclesCompleted,
      remainders: blueprint.outputs.map((line) => job.outputRemainders.get(line.resourceKey) ?? 0),
      cycleParameters: null,
      changed: false,
    }
  }

  /** The amount the floor holds of a line's resource. */
  private readonly held = (line: FloorLine): number => this.amounts[line.resource] ?? 0

  /** Adds units of a resource, or takes them when `amount` is negative. Adding none adds no row. */
  private add(resource: number, amount: number): void {
    if (amount === 0) {
      return
    }
    this.amounts[resource] = (this.amounts[resource] ?? 0) + amount
    this.trackUse(amount * (this.volumesCm3[resource] ?? 0))
    if (this.present[resource] !== true) {
      this.present[resource] = true
      this.added.push(resource)
    }
    this.inventoryChanged = true
  }

  /** Adds a change of the storage use, or stops tracking the use when it would be inexact. */
  private trackUse(changeCm3: number): void {
    if (this.useCm3 === null) {
      return
    }
    const next = this.useCm3 + changeCm3
    this.useCm3 = Number.isSafeInteger(changeCm3) && Number.isSafeInteger(next) ? next : null
  }

  /** Whether the amounts need more room than the capacity (ADR-0007, section 8). */
  private isOverCapacity(): boolean {
    return this.useCm3 === null
      ? exceedsCapacity(this.amounts, this.volumesCm3, this.capacityCm3)
      : this.useCm3 > this.capacityCm3
  }

  private inventory(): Map<string, Quantity> {
    const inventory = new Map<string, Quantity>()
    for (const resourceKey of this.state.inventory.keys()) {
      inventory.set(resourceKey, this.quantity(this.indexOf(resourceKey)))
    }
    for (const resource of this.added) {
      inventory.set(this.resourceKeys[resource] ?? '', this.quantity(resource))
    }
    return inventory
  }

  private quantity(resource: number): Quantity {
    return toQuantity(this.amounts[resource] ?? 0, this.resourceKeys[resource])
  }

  private jobFromFloor(job: FloorJob): FactoryJob {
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
}
