import {
  compareKeys,
  conditionWarningEntry,
  isUnfinishedJob,
  observedCondition,
  observedThrottle,
  StationConditionWatch,
  STORAGE_OVER_CAPACITY,
  type ObservedStationCondition,
  type StationConditionWarningEntry,
} from './conditions.js'
import { stationSlowdownReason } from './efficiency.js'
import {
  cycleOutput,
  factoryCycleParameters,
  factoryStartBlocker,
  FULL_STATION_PERMILLE,
  type FactoryBlockedReason,
  type FactoryJob,
} from './factory.js'
import { FloorBurn } from './floor-burn.js'
import { FloorEfficiency } from './floor-efficiency.js'
import { FloorInventory } from './floor-inventory.js'
import { closeFloorJob, openFloorJob, type FloorJob, type FloorLine } from './floor-job.js'
import type { FactoryBatchFinishedEntry, FactoryFirstCycleFinishedEntry } from './journal.js'
import type { StationRules } from './rules.js'
import type { StationState } from './state.js'

type FloorJournalEntry =
  FactoryBatchFinishedEntry | FactoryFirstCycleFinishedEntry | StationConditionWarningEntry

/** The `resource_dry` condition of a burned resource, by index. */
interface FloorDryCondition {
  readonly resource: number
  readonly observed: ObservedStationCondition
}

const OBSERVED_OVER_CAPACITY = observedCondition(STORAGE_OVER_CAPACITY)

/**
 * A mutable working copy of the factories of a station. The factory terms open one, apply the steps
 * of ADR-0006, section 6 that are theirs, and turn it back into a state, so the per-instant path
 * and the fast path of `factoryCycleEndTerm.skipAhead` run the same code.
 *
 * The fast path replays thousands of cycle ends on one floor, so nothing here looks a resource up
 * by key or builds a state per cycle. For it the floor also does the work of the other terms
 * between and at cycle ends: the burn (`FloorBurn`), the station factor (`FloorEfficiency`) and the
 * observed conditions.
 *
 * Nothing outside the factory terms holds a floor, so its mutability never leaks.
 */
export class FactoryFloor {
  private readonly state: StationState
  private readonly rules: StationRules
  private readonly inventory: FloorInventory
  private readonly burn: FloorBurn
  /** In ascending slot order, the order of the start pass. */
  private readonly jobs: FloorJob[] = []
  /** Opened the first time the fast path needs it, as is `watch`. */
  private efficiency: FloorEfficiency | null = null
  private watch: StationConditionWatch | null = null
  /** In resource key order. */
  private readonly dryConditions: readonly FloorDryCondition[]
  /**
   * Whether a condition other than the storage use may have changed since the last
   * `observeConditions`. A job that ends a cycle and starts the next at the same instant changes
   * none, so the fast path observes nothing at most cycle ends.
   */
  private observedMayChange = true
  private observedOverCapacity: boolean | null = null
  private readonly entries: FloorJournalEntry[] = []

  private constructor(state: StationState, rules: StationRules) {
    this.state = state
    this.rules = rules
    this.inventory = new FloorInventory(state, rules.storage)
    this.burn = new FloorBurn(state, rules, this.inventory)
    this.dryConditions = this.burn.burned
      .map(({ resource, resourceKey }) => ({
        resource,
        observed: observedCondition({ kind: 'resource_dry', resourceKey }),
      }))
      .sort((left, right) => compareKeys(left.observed, right.observed))
    for (const building of state.buildings) {
      if (building.job !== null) {
        this.jobs.push(openFloorJob(building, building.job, rules, this.inventory))
      }
    }
  }

  /**
   * Opens a floor on a station.
   *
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
   * The next instant at which consumption changes the station (`nextConsumptionChangeAt` in
   * `water.ts`), which starts and outputs move. The fast path stops before it, so that the
   * simulation applies it with every step.
   */
  nextConsumptionChangeAt(): number | null {
    return this.burn.nextChangeAt()
  }

  /** The next instant at which a condition record closes, which `observeConditions` moves. */
  nextConditionCloseAt(): number | null {
    return this.openWatch().nextCloseAt()
  }

  /** Burns what the station consumes from the floor's instant to `at`, as the water term does. */
  burnTo(at: number): void {
    if (this.burn.burnTo(at)) {
      this.observedMayChange = true
    }
  }

  /**
   * Step 2 of an instant for the factories: every cycle that ends at or before `at` adds its
   * outputs and counts as completed. A batch that reaches its target becomes `completed` and drops
   * its remainders (ADR-0006, section 3); any other job is `pending` until the start pass.
   */
  completeCyclesAt(at: number): void {
    for (const job of this.jobs) {
      if (job.cycleEnd === null || job.cycleEnd > at) {
        continue
      }
      for (let line = 0; line < job.outputs.length; line += 1) {
        const output = job.outputs[line]
        if (output === undefined) {
          continue
        }
        const { added, remainder } = cycleOutput(
          output.amount,
          job.cycleOutputPermille,
          job.remainders[line] ?? 0,
        )
        job.remainders[line] = remainder
        this.add(output.resource, added)
      }
      job.cyclesCompleted += 1
      job.cycleEnd = null
      if (job.original.targetCycles !== null && job.cyclesCompleted >= job.original.targetCycles) {
        job.status = 'completed'
        job.remainders.fill(0)
        this.observedMayChange = true
        this.entries.push({
          kind: 'factory_batch_finished',
          occurredAt: at,
          buildingId: job.building.id,
          buildingType: job.building.buildingType,
          blueprintId: job.original.blueprintId,
          cyclesCompleted: job.cyclesCompleted,
        })
      } else {
        job.status = 'pending'
        if (job.cyclesCompleted === 1) {
          this.entries.push({
            kind: 'factory_first_cycle_finished',
            occurredAt: at,
            buildingId: job.building.id,
            buildingType: job.building.buildingType,
            blueprintId: job.original.blueprintId,
          })
        }
      }
      job.changed = true
    }
  }

  /**
   * Step 3 of an instant, the start pass: every `pending` or `blocked` job, in slot order, takes the
   * inputs of one cycle and starts it at full speed, or is `blocked` with its reason. The warning
   * of a block is written by the conditions step.
   */
  startPass(at: number): void {
    // ADR-0007 checks the capacity at each job's turn. Once is the same: a start only takes units,
    // and no job starts while the station is over capacity.
    let overCapacity: boolean | null = null
    for (const job of this.jobs) {
      if (job.status !== 'pending' && job.status !== 'blocked') {
        continue
      }
      overCapacity ??= this.inventory.isOverCapacity()
      const reason = factoryStartBlocker(job.inputs, this.held, overCapacity)
      if (reason === null) {
        if (job.status === 'blocked') {
          this.observedMayChange = true
        }
        for (const input of job.inputs) {
          this.add(input.resource, -input.amount)
        }
        job.fullSpeedCycle ??= factoryCycleParameters(
          job.blueprint,
          job.buildingRules,
          job.building.level,
          FULL_STATION_PERMILLE,
        )
        job.cycleStartedAt = at
        job.cycleDurationMs = job.fullSpeedCycle.durationMs
        job.cycleOutputPermille = job.fullSpeedCycle.outputPermille
        job.cycleEnd = at + job.cycleDurationMs
        job.status = 'running'
        job.blockedReason = null
        job.changed = true
      } else if (job.status !== 'blocked' || job.blockedReason !== reason) {
        job.status = 'blocked'
        job.blockedReason = reason
        job.changed = true
        this.observedMayChange = true
      }
    }
  }

  /**
   * Step 4 of an instant for the fast path, the counterpart of `terms/station-factor.ts`: every
   * cycle that `startPass(at)` just started takes the duration at the station factor.
   */
  applyStationFactor(at: number): void {
    const efficiency = this.openEfficiency()
    if (efficiency.isFullForAnyJobs()) {
      return
    }
    let permille: number | null = null
    for (const job of this.jobs) {
      if (job.status !== 'running' || job.cycleStartedAt !== at) {
        continue
      }
      permille ??= efficiency.factors().stationPermille
      if (permille === FULL_STATION_PERMILLE) {
        return
      }
      if (job.slowed?.permille !== permille) {
        const { durationMs } = factoryCycleParameters(
          job.blueprint,
          job.buildingRules,
          job.building.level,
          permille,
        )
        job.slowed = { permille, durationMs }
      }
      job.cycleDurationMs = job.slowed.durationMs
      job.cycleEnd = at + job.cycleDurationMs
      job.changed = true
    }
  }

  /**
   * The end of an instant for the fast path, the counterpart of `terms/station-conditions.ts`: sees
   * the conditions of `observeStationConditions`, in its order, without building the list. The
   * fast path stops before the next record closes, so none closes here.
   */
  observeConditions(at: number): void {
    const overCapacity = this.inventory.isOverCapacity()
    if (!this.observedMayChange && overCapacity === this.observedOverCapacity) {
      return
    }
    this.observedMayChange = false
    this.observedOverCapacity = overCapacity

    const watch = this.openWatch()
    watch.beginObservation()
    const efficiency = this.openEfficiency()
    if (this.jobs.some(isUnfinishedJob) && !efficiency.isFullForAnyJobs()) {
      const factors = efficiency.factors()
      const reason = stationSlowdownReason(factors)
      if (reason !== null) {
        this.see(watch, observedThrottle(reason, factors.stationPermille), at)
      }
    }
    if (overCapacity) {
      this.see(watch, OBSERVED_OVER_CAPACITY, at)
    }
    for (const { resource, observed } of this.dryConditions) {
      if (this.burn.isDry(resource)) {
        this.see(watch, observed, at)
      }
    }
    for (const job of this.jobs) {
      if (job.status === 'blocked' && job.blockedReason !== null) {
        this.see(watch, this.blockedCondition(job, job.blockedReason), at)
      }
    }
    watch.endObservation(at)
  }

  /** The journal entries of the changes the floor applied, in the order it applied them. */
  journal(): FloorJournalEntry[] {
    return [...this.entries]
  }

  /**
   * The station with the changes of the floor, at the instant it burned to.
   *
   * @returns `state` itself when nothing changed, otherwise a new state that shares every value
   *   that did not change.
   * @throws DomainError `invalid_quantity` when an amount leaves the safe integer range.
   */
  toState(): StationState {
    const { state, inventory, burn, watch } = this
    const changedJobs = new Map<string, FactoryJob>()
    for (const job of this.jobs) {
      if (job.changed) {
        changedJobs.set(job.building.id, closeFloorJob(job))
      }
    }
    const conditions = watch?.hasChanged() === true ? watch.toRecords() : state.conditions
    if (
      changedJobs.size === 0 &&
      !inventory.hasChanged() &&
      !burn.hasChanged() &&
      conditions === state.conditions &&
      burn.instant() === state.lastSimulatedAt
    ) {
      return state
    }
    return {
      ...state,
      lastSimulatedAt: burn.instant(),
      buildings:
        changedJobs.size === 0
          ? state.buildings
          : state.buildings.map((building) => {
              const job = changedJobs.get(building.id)
              return job === undefined ? building : { ...building, job }
            }),
      inventory: inventory.hasChanged() ? inventory.toInventory() : state.inventory,
      consumptionRemainders: burn.hasChanged() ? burn.toRemainders() : state.consumptionRemainders,
      conditions,
    }
  }

  private readonly held = (line: FloorLine): number => this.inventory.amountOf(line.resource)

  private add(resource: number, amount: number): void {
    if (this.burn.add(resource, amount)) {
      this.observedMayChange = true
    }
  }

  private openEfficiency(): FloorEfficiency {
    return (this.efficiency ??= new FloorEfficiency(
      this.state,
      this.rules,
      this.jobs,
      this.inventory,
      this.burn,
    ))
  }

  private openWatch(): StationConditionWatch {
    return (this.watch ??= StationConditionWatch.open(this.state.conditions))
  }

  /** Tells the watch that a condition holds, and writes its warning when it begins. */
  private see(watch: StationConditionWatch, observed: ObservedStationCondition, at: number): void {
    if (watch.see(observed.key, observed.condition, at)) {
      this.entries.push(conditionWarningEntry(observed.warning, at))
    }
  }

  private blockedCondition(job: FloorJob, reason: FactoryBlockedReason): ObservedStationCondition {
    return (job.blockedConditions[reason] ??= observedCondition({
      kind: 'factory_blocked',
      buildingId: job.building.id,
      buildingType: job.building.buildingType,
      blueprintId: job.original.blueprintId,
      reason,
    }))
  }
}
