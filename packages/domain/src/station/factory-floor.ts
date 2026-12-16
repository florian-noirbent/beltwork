import { consumeCheckedStock, MILLIONTHS_PER_UNIT, toQuantity, type Quantity } from '../quantity.js'
import { evaluateStat } from '../buildings/level-scaling.js'
import {
  conditionWarningEntry,
  observedCondition,
  observedThrottle,
  STATION_THROTTLED,
  stationConditionKey,
  StationConditionWatch,
  STORAGE_OVER_CAPACITY,
  type ObservedStationCondition,
  type StationConditionWarningEntry,
} from './conditions.js'
import { stationFactorPermille, stationSlowdownReason } from './efficiency.js'
import {
  cycleOutput,
  factoryCycleDurationMs,
  factoryCycleParameters,
  factoryJobRules,
  factoryStartBlocker,
  FULL_STATION_PERMILLE,
  type FactoryBlockedReason,
  type FactoryCycle,
  type FactoryJob,
} from './factory.js'
import { buildingDissipationMhps, buildingHeatMhps } from './heat.js'
import { coveragePermille } from './permille.js'
import { isBuiltLifeSupport } from './life-support.js'
import { buildingDrawW, buildingGenerationW, isBuildingActive } from './power.js'
import type { FactoryBatchFinishedEntry } from './journal.js'
import type { FactoryBlueprint, FactoryBuildingRules, RecipeLine, StationRules } from './rules.js'
import { stationRigsAway, type StationBuildingState, type StationState } from './state.js'
import { exceedsCapacity, storageCapacityCm3, unitVolumeCm3, type StorageRules } from './storage.js'
import { burnRates, consumptionChangeAfterMs, dryAfterMs, type BurningStock } from './water.js'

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
  /**
   * Duration at full speed and output efficiency of a cycle at the building's level, computed
   * once.
   */
  cycleParameters: Omit<FactoryCycle, 'startedAt'> | null
  /**
   * The last station factor below full speed that fixed a cycle of the job, and the duration it
   * gave, or `null` before the first one. A station has few distinct factors, so most starts read
   * the duration here.
   */
  slowed: { readonly permille: number; readonly durationMs: number } | null
  /** The job's `factory_blocked` condition for each reason, built the first time it is seen. */
  readonly blockedConditions: Partial<Record<FactoryBlockedReason, ObservedStationCondition>>
  changed: boolean
}

/** What one building draws, produces in heat and generates in one of its states. */
interface FloorLoad {
  /** Draw in whole watts. */
  readonly drawW: number
  /** Heat produced in whole mhps. */
  readonly heatMhps: number
  /** Generation in whole watts. */
  readonly generationW: number
}

/** A built building that consumes resources: the resources it consumes, by index. */
interface FloorConsumer {
  readonly resources: readonly number[]
}

/** A built generator: the resources it consumes, by index, and its load in each state. */
interface FloorGenerator extends FloorConsumer {
  readonly supplied: FloorLoad
  readonly dry: FloorLoad
}

/**
 * The loads of a station that decide its efficiency factor (ADR-0007, sections 4 and 5), split by
 * what can change on the floor: a job's building is active while its cycle runs, and a generator
 * while what it consumes is not dry. The state of every other building depends only on levels and
 * on the rigs away, which no factory step changes.
 */
interface FloorLoads {
  /** The sum of the loads of every building that is neither a job's building nor a generator. */
  readonly fixed: FloorLoad
  /** Dissipation of the station in whole mhps. */
  readonly dissipationMhps: number
  /** The idle and the active load of each job's building, in the order of the floor's jobs. */
  readonly jobs: readonly { readonly idle: FloorLoad; readonly active: FloorLoad }[]
  /** Every built generator. */
  readonly generators: readonly FloorGenerator[]
  /**
   * Every built life support building. While one of them is dry the factor is the floor (ADR-0007,
   * section 7); its load is part of `fixed`, since it is always idle.
   */
  readonly lifeSupport: readonly FloorConsumer[]
  /**
   * Whether the factor is full speed whenever every generator is supplied: with each job's building
   * in the state that draws the most and produces the most heat, and each generator supplied, power
   * and heat are still covered. The factor only rises when draw or heat falls or generation rises,
   * so while the generators and life support are supplied the floor then needs no factor at all.
   */
  readonly fullWhileSupplied: boolean
}

/** The bits of a whole number that a `number` holds exactly. */
const MAX_LOAD_STATE_BITS = 52

/** A resource that the station burns, as the floor holds it: its index and its rate. */
interface FloorBurn {
  readonly resource: number
  /** Millionths of a unit per millisecond, at least 1. */
  readonly rate: number
}

/** The `resource_dry` condition of a burned resource, by index. */
interface FloorDryCondition {
  readonly resource: number
  readonly observed: ObservedStationCondition
}

/** The observed over-capacity condition, the same for every floor. */
const OBSERVED_OVER_CAPACITY = observedCondition(STORAGE_OVER_CAPACITY)

/** The key of the throttled condition. */
const THROTTLED_KEY = stationConditionKey(STATION_THROTTLED)

/**
 * A mutable working copy of the factories of a station: their jobs and the inventory. The factory
 * terms open one, apply the steps of ADR-0006, section 6 that are theirs at one instant, and turn it
 * back into a state, so the per-instant path and the fast path of `factoryCycleEndTerm.skipAhead`
 * run the same code. Jobs are kept in ascending slot order, the order of the start pass.
 *
 * The floor also burns what the station consumes (ADR-0007, section 6), so that the fast path can
 * replay the continuous part of the simulation between two cycle ends (`burnTo`), and it knows the
 * next instant at which consumption changes the station (`nextConsumptionChangeAt`), which its
 * own steps move: a start that takes water brings the dry instant forward, and an output raises
 * the use of storage. The rates depend only on the buildings, which no factory step changes, so
 * they are read once when the floor opens.
 *
 * The inventory is held as an array of amounts indexed by resource, and each job's recipe lines
 * point into it, so a run of thousands of cycles does no map lookup and builds no state per cycle.
 * The floor also knows the storage capacity of the station and the volume of each resource, so the
 * start pass checks the capacity on the amounts it holds (ADR-0007, section 8). The capacity
 * depends only on building levels, which no factory step changes, so it is computed once when the
 * floor opens.
 *
 * For the fast path the floor also applies the station factor of a start (`applyStationFactor`,
 * ADR-0007, section 7). The loads it reads depend on levels and on the rigs away, which no factory
 * step changes, except for the state of each job's building and the supply of each generator, so
 * it computes them once, the first time it needs a factor, and then only sums them. While life
 * support is dry the factor is the floor whatever the loads. It also observes the conditions that
 * the journal watches at the end of each instant (`observeConditions`, roadmap item `P4-07`), with
 * the same condition records as the station conditions term, and knows when the next record
 * closes (`nextConditionCloseAt`), which its own observations move.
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
   * costs one comparison. It is `NaN` once a sum or a change leaves the safe integer range, where
   * it could no longer be exact; every check then sums the amounts again (`exceedsCapacity`). `NaN`
   * rather than `null` keeps the field a plain number, which the fast path writes at every change.
   */
  private useCm3 = 0
  /** Whether the station has a row for each resource. */
  private readonly present: boolean[] = []
  /** Resources without a row that the floor added, in the order it added them. */
  private readonly added: number[] = []
  private inventoryChanged = false
  private readonly storage: StorageRules
  /** The resources the station burns, with their rates. */
  private readonly burns: FloorBurn[] = []
  /**
   * Consumption remainder of each resource, by resource index, in millionths of a unit. A resource
   * the station does not burn holds 0, and the floor never changes it.
   */
  private readonly remainders: number[] = []
  private remaindersChanged = false
  /** The instant the floor is at: the state's `lastSimulatedAt`, and later once it burns. */
  private at: number
  /**
   * The cached answer of `nextConsumptionChangeAt`, or `undefined` once an amount changed in a way
   * that can move it. Burning does not move it: the dry instant `t + ceil(F / B)` and the fits
   * instant stay where they are while the fuel burns down towards them.
   */
  private consumptionChange: number | null | undefined = undefined
  /** Whether each resource index is burned. */
  private readonly burned: boolean[] = []
  /** The loads of the station factor, computed the first time a factor is needed. */
  private loads: FloorLoads | null = null
  /** The factor that `stationPermille` computed last, with the states it holds for. */
  private lastPermille: { states: number; permille: number } | null = null
  /** The `resource_dry` condition of each burned resource, in resource key order. */
  private readonly dryConditions: FloorDryCondition[] = []
  /** The working copy of the condition records, opened the first time the floor needs it. */
  private watch: StationConditionWatch | null = null
  /**
   * Whether something that `observeConditions` reads may have changed since its last call, other
   * than the storage use: a job blocked, changed its blocked reason, started after a block or
   * completed, or a burned resource ran out or came back. It is `true` before the first call. A job
   * whose cycle ends and whose next one starts at the same instant changes none of them, so the
   * fast path observes nothing new at most cycle ends.
   */
  private observedMayChange = true
  /** Whether the station was over capacity at the last call of `observeConditions`. */
  private observedOverCapacity: boolean | null = null
  /** The station factor that `applyStationFactor` computed last, and its instant. */
  private factorAt = Number.NaN
  private factorPermille = FULL_STATION_PERMILLE
  /** The journal entries of the changes the floor applied, in the order it applied them. */
  private readonly entries: (FactoryBatchFinishedEntry | StationConditionWarningEntry)[] = []

  private readonly state: StationState
  private readonly rules: StationRules

  private constructor(state: StationState, rules: StationRules) {
    this.state = state
    this.rules = rules
    this.storage = rules.storage
    this.at = state.lastSimulatedAt
    this.capacityCm3 = storageCapacityCm3(state.buildings, rules.storage)
    for (const [resourceKey, amount] of state.inventory) {
      const resource = this.indexOf(resourceKey, amount, true)
      this.trackUse(amount * (this.volumesCm3[resource] ?? 0))
    }
    for (const [resourceKey, rate] of burnRates(state.buildings, rules.consumption)) {
      const resource = this.indexOf(resourceKey)
      this.burns.push({ resource, rate })
      this.burned[resource] = true
      this.remainders[resource] = state.consumptionRemainders.get(resourceKey) ?? 0
      this.dryConditions.push({
        resource,
        observed: observedCondition({ kind: 'resource_dry', resourceKey }),
      })
    }
    this.dryConditions.sort((left, right) =>
      left.observed.key < right.observed.key ? -1 : left.observed.key > right.observed.key ? 1 : 0,
    )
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
   * target becomes `completed` and drops its remainders (ADR-0006, section 3), with a
   * `factory_batch_finished` journal entry dated at `at`, and any other job is `pending` until the
   * start pass.
   *
   * @param at The instant being applied.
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
      }
      job.changed = true
    }
  }

  /**
   * Step 3 of an instant, the start pass: every job that is `pending` or `blocked` tries to start a
   * cycle at `at`, in ascending slot order. A job does not start while the station is over
   * capacity (`storage_full`) or lacks an input (`missing_inputs`). A start takes all inputs of one
   * cycle at once, so an earlier building can leave too little for a later one. A job that cannot
   * start is `blocked` with its reason. The journal entry of a block is the warning of its
   * `factory_blocked` condition, which the conditions step writes at the end of the instant
   * (`observeConditions` on the floor, the station conditions term on a state).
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
        if (job.status === 'blocked') {
          this.observedMayChange = true
        }
        for (const input of job.inputs) {
          this.add(input.resource, -input.amount)
        }
        job.cycleParameters ??= factoryCycleParameters(
          job.blueprint,
          job.buildingRules,
          job.building.level,
          FULL_STATION_PERMILLE,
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
        this.observedMayChange = true
      }
    }
  }

  /**
   * Step 4 of an instant, the station factor (ADR-0007, section 7): every cycle that the start pass
   * started at `at` at full speed takes the duration at the station efficiency factor of the
   * floor after the start pass. It is the step of the station factor term
   * (`terms/station-factor.ts`) on the floor, for the fast path, and gives the factor that
   * `stationEfficiency` gives on the state: the floor counts the same loads, with each job's
   * building active while its cycle runs and each generator supplied while what it consumes is not
   * dry, and gives the floor while life support is dry.
   *
   * The fast path calls it right after `startPass(at)`, so every cycle that started at `at` has
   * the duration at full speed, and nothing is left to do when the factor is full.
   *
   * @param at The instant being applied.
   */
  applyStationFactor(at: number): void {
    this.loads ??= this.computeLoads()
    if (
      this.loads.fullWhileSupplied &&
      this.allSupplied(this.loads.generators) &&
      this.allSupplied(this.loads.lifeSupport)
    ) {
      return
    }
    let permille: number | null = null
    for (const job of this.jobs) {
      if (job.status !== 'running' || job.cycleStartedAt !== at) {
        continue
      }
      if (permille === null) {
        permille = this.stationPermille()
        this.factorAt = at
        this.factorPermille = permille
      }
      if (permille === FULL_STATION_PERMILLE) {
        return
      }
      if (job.slowed?.permille !== permille) {
        job.slowed = {
          permille,
          durationMs: factoryCycleDurationMs(
            job.blueprint.baseDurationSec,
            evaluateStat(job.buildingRules.speed, job.building.level),
            permille,
          ),
        }
      }
      job.cycleDurationMs = job.slowed.durationMs
      job.cycleEnd = at + job.cycleDurationMs
      job.changed = true
    }
  }

  /**
   * The station efficiency factor of the floor's jobs and amounts, in whole thousandths: the floor
   * while life support is dry. Otherwise, on the floor the factor depends only on which jobs run a
   * cycle and which generators are supplied, so the floor keeps the factor of the last such
   * combination: in a long run most starts meet the combination of the start before.
   */
  private stationPermille(): number {
    const loads = (this.loads ??= this.computeLoads())
    if (!this.allSupplied(loads.lifeSupport)) {
      return this.rules.efficiencyFloorPermille
    }
    const states = this.loadStates(loads)
    if (states !== null && this.lastPermille?.states === states) {
      return this.lastPermille.permille
    }
    const permille = this.permilleOf(loads)
    this.lastPermille = states === null ? null : { states, permille }
    return permille
  }

  /**
   * Which jobs run a cycle and which generators are supplied, one bit each, or `null` for a
   * station with more of them than a whole number holds exactly.
   */
  private loadStates(loads: FloorLoads): number | null {
    if (this.jobs.length + loads.generators.length > MAX_LOAD_STATE_BITS) {
      return null
    }
    let states = 0
    for (const job of this.jobs) {
      states = states * 2 + (job.status === 'running' ? 1 : 0)
    }
    for (const generator of loads.generators) {
      states = states * 2 + (this.isSupplied(generator) ? 1 : 0)
    }
    return states
  }

  /** The factor from the loads, with each job's building and each generator in its state. */
  private permilleOf(loads: FloorLoads): number {
    const { powerPermille, heatPermille } = this.coveragesOf(loads)
    return stationFactorPermille(
      powerPermille,
      heatPermille,
      this.rules.efficiencyFloorPermille,
      false,
    )
  }

  /**
   * The power and heat factors from the loads, with each job's building and each generator in its
   * state.
   */
  private coveragesOf(loads: FloorLoads): { powerPermille: number; heatPermille: number } {
    let { drawW, heatMhps, generationW } = loads.fixed
    for (let index = 0; index < this.jobs.length; index += 1) {
      const jobLoads = loads.jobs[index]
      const load = this.jobs[index]?.status === 'running' ? jobLoads?.active : jobLoads?.idle
      drawW += load?.drawW ?? 0
      heatMhps += load?.heatMhps ?? 0
    }
    for (const generator of loads.generators) {
      const load = this.isSupplied(generator) ? generator.supplied : generator.dry
      drawW += load.drawW
      heatMhps += load.heatMhps
      generationW += load.generationW
    }
    return {
      powerPermille: coveragePermille(generationW, drawW),
      heatPermille: coveragePermille(loads.dissipationMhps, heatMhps),
    }
  }

  /**
   * The end of an instant for the conditions that the journal watches (roadmap item `P4-07`): the
   * step of the station conditions term (`terms/station-conditions.ts`) on the floor, for the fast
   * path, which calls it after `applyStationFactor(at)`. It sees the conditions that
   * `observeStationConditions` reads on the state: the throttle while a job is not completed, the
   * storage over capacity, each dry burned resource and each blocked job, and writes the warning
   * of each that begins. The fast path stops before the next record closes
   * (`nextConditionCloseAt`), so no record closes here.
   *
   * @param at The instant being applied.
   */
  observeConditions(at: number): void {
    const overCapacity = this.isOverCapacity()
    if (!this.observedMayChange && overCapacity === this.observedOverCapacity) {
      // Every condition that held at the last call still holds and no other began, so every
      // record is as that call left it.
      return
    }
    this.observedMayChange = false
    this.observedOverCapacity = overCapacity

    const watch = (this.watch ??= StationConditionWatch.open(this.state.conditions))
    watch.beginObservation()
    if (
      this.hasUnfinishedJob() &&
      this.isThrottled(at) &&
      watch.see(THROTTLED_KEY, STATION_THROTTLED, at)
    ) {
      this.entries.push(conditionWarningEntry(this.throttle().warning, at))
    }
    if (overCapacity) {
      this.see(watch, OBSERVED_OVER_CAPACITY, at)
    }
    for (const { resource, observed } of this.dryConditions) {
      if (this.isDry(resource)) {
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

  /**
   * The next instant at which a condition record closes, which the floor's observations move: a
   * condition that clears starts a hold, and one that comes back within its hold ends it.
   *
   * @returns An instant in whole milliseconds, or `null` while no record has cleared.
   */
  nextConditionCloseAt(): number | null {
    this.watch ??= StationConditionWatch.open(this.state.conditions)
    return this.watch.nextCloseAt()
  }

  /** Tells the watch that a condition holds, and writes its warning when it begins. */
  private see(watch: StationConditionWatch, observed: ObservedStationCondition, at: number): void {
    if (watch.see(observed.key, observed.condition, at)) {
      this.entries.push(conditionWarningEntry(observed.warning, at))
    }
  }

  /** The `factory_blocked` condition of a job for a reason. */
  private blockedCondition(job: FloorJob, reason: FactoryBlockedReason): ObservedStationCondition {
    return (job.blockedConditions[reason] ??= observedCondition({
      kind: 'factory_blocked',
      buildingId: job.building.id,
      buildingType: job.building.buildingType,
      blueprintId: job.original.blueprintId,
      reason,
    }))
  }

  /** Whether a job of the floor can still run cycles. */
  private hasUnfinishedJob(): boolean {
    for (const job of this.jobs) {
      if (job.status !== 'completed') {
        return true
      }
    }
    return false
  }

  /**
   * Whether the station factor of the floor is below full speed at `at`, with the factor that
   * `applyStationFactor` computed at the same instant when it computed one.
   */
  private isThrottled(at: number): boolean {
    const loads = (this.loads ??= this.computeLoads())
    if (
      loads.fullWhileSupplied &&
      this.allSupplied(loads.generators) &&
      this.allSupplied(loads.lifeSupport)
    ) {
      return false
    }
    const permille = this.factorAt === at ? this.factorPermille : this.stationPermille()
    return permille < FULL_STATION_PERMILLE
  }

  /** The throttle of a floor that `isThrottled`, with its reason and factor. */
  private throttle(): ObservedStationCondition {
    const loads = (this.loads ??= this.computeLoads())
    const stationPermille = this.stationPermille()
    const reason = stationSlowdownReason({
      ...this.coveragesOf(loads),
      lifeSupportDry: !this.allSupplied(loads.lifeSupport),
      stationPermille,
    })
    if (reason === null) {
      throw new Error('the floor reads a throttle at full speed')
    }
    return observedThrottle(reason, stationPermille)
  }

  /**
   * Whether a generator or life support is supplied: every resource it consumes has fuel, whole
   * units or a consumption remainder (ADR-0007, section 6).
   */
  private isSupplied(consumer: FloorConsumer): boolean {
    for (const resource of consumer.resources) {
      if ((this.amounts[resource] ?? 0) === 0 && (this.remainders[resource] ?? 0) === 0) {
        return false
      }
    }
    return true
  }

  /** Whether every one of some generators or life support buildings is supplied. */
  private allSupplied(consumers: readonly FloorConsumer[]): boolean {
    for (const consumer of consumers) {
      if (!this.isSupplied(consumer)) {
        return false
      }
    }
    return true
  }

  /** The loads of the station factor, from the buildings of the state and the floor's jobs. */
  private computeLoads(): FloorLoads {
    const { rules } = this
    const rigsAway = stationRigsAway(this.state)
    const loadOf = (building: StationBuildingState, active: boolean): FloorLoad => ({
      drawW: buildingDrawW(building, rules, active, rigsAway),
      heatMhps: buildingHeatMhps(building, rules, active),
      generationW: buildingGenerationW(building, rules, active),
    })
    const fixed = { drawW: 0, heatMhps: 0, generationW: 0 }
    let dissipationMhps = 0
    const generators: FloorGenerator[] = []
    const lifeSupport: FloorConsumer[] = []
    const consumedResources = (building: StationBuildingState): number[] =>
      (rules.consumption.get(building.buildingType) ?? []).map(({ resourceKey }) =>
        this.indexOf(resourceKey),
      )
    for (const building of this.state.buildings) {
      dissipationMhps += buildingDissipationMhps(building, rules)
      if (isBuiltLifeSupport(building, rules.lifeSupport)) {
        lifeSupport.push({ resources: consumedResources(building) })
      }
      if (building.job !== null) {
        continue
      }
      if (
        building.level >= 1 &&
        rules.power.buildings.get(building.buildingType)?.role.kind === 'generator'
      ) {
        generators.push({
          resources: consumedResources(building),
          supplied: loadOf(building, true),
          dry: loadOf(building, false),
        })
        continue
      }
      const load = loadOf(building, isBuildingActive(building, this.state, rules, rigsAway))
      fixed.drawW += load.drawW
      fixed.heatMhps += load.heatMhps
      fixed.generationW += load.generationW
    }
    const jobs = this.jobs.map((job) => ({
      idle: loadOf(job.building, false),
      active: loadOf(job.building, true),
    }))
    const worst = { ...fixed }
    for (const { idle, active } of jobs) {
      worst.drawW += Math.max(idle.drawW, active.drawW)
      worst.heatMhps += Math.max(idle.heatMhps, active.heatMhps)
      worst.generationW += Math.min(idle.generationW, active.generationW)
    }
    for (const { supplied } of generators) {
      worst.drawW += supplied.drawW
      worst.heatMhps += supplied.heatMhps
      worst.generationW += supplied.generationW
    }
    return {
      fixed,
      dissipationMhps,
      jobs,
      generators,
      lifeSupport,
      fullWhileSupplied:
        coveragePermille(worst.generationW, worst.drawW) === FULL_STATION_PERMILLE &&
        coveragePermille(dissipationMhps, worst.heatMhps) === FULL_STATION_PERMILLE,
    }
  }

  /**
   * The continuous part of the simulation from the floor's instant to `at`: every resource the
   * station burns loses `min(fuel, rate * elapsed)` millionths of a unit, with the same function as
   * the water term (`consumeContinuously`, here without its checks), so the fast path burns exactly what the simulation burns
   * between two instants. The floor is then at `at`.
   *
   * @param at An instant not before the floor's instant.
   */
  burnTo(at: number): void {
    const elapsed = at - this.at
    if (elapsed <= 0) {
      return
    }
    this.at = at
    for (const { resource, rate } of this.burns) {
      const amount = this.amounts[resource] ?? 0
      const remainderMillionths = this.remainders[resource] ?? 0
      if (amount === 0 && remainderMillionths === 0) {
        continue
      }
      // The floor's amounts and remainders are valid, so the burn needs no checks.
      const after = consumeCheckedStock(
        { amount: amount as Quantity, remainderMillionths },
        rate,
        elapsed,
      )
      this.add(resource, after.amount - amount, true)
      if (after.remainderMillionths !== remainderMillionths) {
        this.remainders[resource] = after.remainderMillionths
        this.remaindersChanged = true
      }
      if (this.isDry(resource)) {
        // The fast path stops before a dry instant, but a burn to it would be a change to observe.
        this.observedMayChange = true
      }
    }
  }

  /**
   * The next instant at which consumption changes the station from the floor's instant on: the dry
   * instant of a burned resource, or the instant at which burning brings the station to capacity
   * (`consumptionChangeAfterMs`, ADR-0007, section 9). The fast path stops before it, so that the
   * simulation applies it with every step.
   *
   * @returns An instant later than the floor's instant, or `null` when there is none.
   */
  nextConsumptionChangeAt(): number | null {
    if (this.consumptionChange === undefined) {
      this.consumptionChange = this.computeConsumptionChange()
    }
    return this.consumptionChange
  }

  /** `nextConsumptionChangeAt` computed from the amounts. */
  private computeConsumptionChange(): number | null {
    if (this.burns.length === 0) {
      return null
    }
    if (!this.isOverCapacity()) {
      // Within capacity, only a dry instant can come: burning lowers the use.
      return this.dryAt()
    }
    const after = consumptionChangeAfterMs(this.stocks(), this.restUseCm3(), this.capacityCm3)
    if (after === null) {
      return null
    }
    const at = BigInt(this.at) + after
    return at <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(at) : null
  }

  /**
   * The journal entries of the changes the floor applied since it was opened: a batch that
   * finished, and the warning of each condition that began at an instant the floor observed, in
   * the order they were applied, so in time order and, at one instant, the cycle ends before the
   * conditions, each step in slot order.
   *
   * @returns A copy of the entries.
   */
  journal(): (FactoryBatchFinishedEntry | StationConditionWarningEntry)[] {
    return [...this.entries]
  }

  /**
   * The station with the jobs and the inventory of the floor.
   *
   * @returns `state` itself when nothing changed, otherwise a new state that shares every building
   * and every value that did not change. `lastSimulatedAt` is the floor's instant: the one of the
   * state the floor was opened on, or the last instant it burned to. The inventory keeps the order
   * of its rows, and the rows the floor added follow in the order it added them.
   * @throws DomainError `invalid_quantity` when an amount leaves the safe integer range.
   */
  toState(): StationState {
    const changedJobs = new Map<string, FactoryJob>()
    for (const job of this.jobs) {
      if (job.changed) {
        changedJobs.set(job.building.id, this.jobFromFloor(job))
      }
    }
    const conditionsChanged = this.watch?.hasChanged() === true
    if (
      changedJobs.size === 0 &&
      !this.inventoryChanged &&
      !this.remaindersChanged &&
      !conditionsChanged &&
      this.at === this.state.lastSimulatedAt
    ) {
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
      lastSimulatedAt: this.at,
      buildings,
      inventory: this.inventoryChanged ? this.inventory() : this.state.inventory,
      consumptionRemainders: this.remaindersChanged
        ? this.consumptionRemainders()
        : this.state.consumptionRemainders,
      conditions:
        conditionsChanged && this.watch !== null ? this.watch.toRecords() : this.state.conditions,
    }
  }

  /**
   * The remainders of the station with those of the floor, without zero entries. The remainder of
   * a resource that nothing burns now stays as the state holds it, as the water term leaves it.
   */
  private consumptionRemainders(): Map<string, number> {
    const remainders = new Map(this.state.consumptionRemainders)
    for (const { resource } of this.burns) {
      const resourceKey = this.resourceKeys[resource] ?? ''
      const remainder = this.remainders[resource] ?? 0
      if (remainder === 0) {
        remainders.delete(resourceKey)
      } else {
        remainders.set(resourceKey, remainder)
      }
    }
    return remainders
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
    this.remainders.push(0)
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
      slowed: null,
      blockedConditions: {},
      changed: false,
    }
  }

  /** The amount the floor holds of a line's resource. */
  private readonly held = (line: FloorLine): number => this.amounts[line.resource] ?? 0

  /**
   * Adds units of a resource, or takes them when `amount` is negative. Adding none adds no row. A
   * change that is not a burn forgets the cached consumption instant when it can move it: it
   * changes a burned resource, or the station is over capacity before or after it.
   */
  private add(resource: number, amount: number, burn = false): void {
    if (amount === 0) {
      return
    }
    // Only a change that is not a burn can move the cached instant, and only while one is cached.
    const mayMove = !burn && this.burns.length > 0 && this.consumptionChange !== undefined
    const moves = mayMove && (this.burned[resource] === true || this.isOverCapacity())
    // A burn's caller checks the dryness itself, once it has set the remainder too.
    const watchesDry = !burn && this.burned[resource] === true
    const wasDry = watchesDry && this.isDry(resource)
    this.amounts[resource] = (this.amounts[resource] ?? 0) + amount
    if (watchesDry && this.isDry(resource) !== wasDry) {
      this.observedMayChange = true
    }
    this.trackUse(amount * (this.volumesCm3[resource] ?? 0))
    if (this.present[resource] !== true) {
      this.present[resource] = true
      this.added.push(resource)
    }
    this.inventoryChanged = true
    if (moves || (mayMove && this.isOverCapacity())) {
      this.consumptionChange = undefined
    }
  }

  /** Whether a resource has no fuel: no whole unit and no consumption remainder. */
  private isDry(resource: number): boolean {
    return (this.amounts[resource] ?? 0) === 0 && (this.remainders[resource] ?? 0) === 0
  }

  /** Adds a change of the storage use, or stops tracking the use when it would be inexact. */
  private trackUse(changeCm3: number): void {
    // Once the use is `NaN` the sum is `NaN` too, so it stays untracked.
    const next = this.useCm3 + changeCm3
    this.useCm3 = Number.isSafeInteger(changeCm3) && Number.isSafeInteger(next) ? next : Number.NaN
  }

  /** Whether the amounts need more room than the capacity (ADR-0007, section 8). */
  private isOverCapacity(): boolean {
    return Number.isNaN(this.useCm3)
      ? exceedsCapacity(this.amounts, this.volumesCm3, this.capacityCm3)
      : this.useCm3 > this.capacityCm3
  }

  /**
   * The first dry instant of a burned resource (`dryAfterMs` from the floor's instant), in plain
   * numbers, which are exact while the fuel and the instant stay in the safe integer range.
   */
  private dryAt(): number | null {
    let earliest: number | null = null
    for (const { resource, rate } of this.burns) {
      const fuel =
        (this.amounts[resource] ?? 0) * MILLIONTHS_PER_UNIT + (this.remainders[resource] ?? 0)
      if (fuel <= 0) {
        continue
      }
      if (!Number.isSafeInteger(fuel)) {
        return this.dryAtExactly()
      }
      // ceil(fuel / rate) without a rounding error: the quotient of the division is corrected.
      let quotient = Math.floor(fuel / rate)
      if (quotient * rate > fuel) {
        quotient -= 1
      } else if ((quotient + 1) * rate <= fuel) {
        quotient += 1
      }
      const at = this.at + quotient + (quotient * rate < fuel ? 1 : 0)
      if (earliest === null || at < earliest) {
        earliest = at
      }
    }
    if (earliest === null || Number.isSafeInteger(earliest)) {
      return earliest
    }
    return this.dryAtExactly()
  }

  /** The burned resources as the instants of consumption read them, in `bigint`. */
  private stocks(): BurningStock[] {
    return this.burns.map(({ resource, rate }) => ({
      fuel:
        BigInt(this.amounts[resource] ?? 0) * BigInt(MILLIONTHS_PER_UNIT) +
        BigInt(this.remainders[resource] ?? 0),
      rate,
      volumeCm3: this.volumesCm3[resource] ?? 0,
    }))
  }

  /** `dryAt` in `bigint`, for fuels or instants beyond the safe integer range. */
  private dryAtExactly(): number | null {
    const after = dryAfterMs(this.stocks())
    if (after === null) {
      return null
    }
    const at = BigInt(this.at) + after
    return at <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(at) : null
  }

  /** The use in cm3 of every resource that the station does not burn, exact for any amounts. */
  private restUseCm3(): bigint {
    const burning = new Set(this.burns.map(({ resource }) => resource))
    let restCm3 = 0n
    this.amounts.forEach((amount, resource) => {
      if (!burning.has(resource)) {
        restCm3 += BigInt(amount) * BigInt(this.volumesCm3[resource] ?? 0)
      }
    })
    return restCm3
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
