import { DomainError } from '../errors.js'
import { stationEfficiency, stationSlowdownReason, type SlowdownReason } from './efficiency.js'
import { FACTORY_BLOCKED_REASONS, type FactoryBlockedReason } from './factory.js'
import type {
  ResourceDryEntry,
  StationConditionClearedEntry,
  StationThrottledEntry,
  StorageOverCapacityEntry,
  FactoryBlockedEntry,
} from './journal.js'
import type { StationRules } from './rules.js'
import type { StationState } from './state.js'
import { isStationOverCapacity } from './storage.js'
import { burnedResources } from './water.js'

/**
 * How long a condition must stay cleared before its record closes (roadmap item `P4-07`): 30
 * minutes. A condition that comes back within the hold continues its record and writes no new
 * warning, so a condition that comes and goes with the factory cycles, such as the waits of a
 * factory that a slower one feeds, writes one warning when it begins and one summary when it has
 * stayed cleared for the hold, not one line per cycle.
 *
 * The hold changes no outcome of the game: it decides only how the journal groups what happened,
 * like the wake window (`STATION_WAKE_WINDOW_MS`), so it is a constant of the code and not a value
 * of the game config. It is longer than the longest cycle that config gives at the efficiency
 * floor (Station Part Assembly, 360 seconds at the speed of 1.1 of its lowest assembler level and
 * a factor of 0.25, is 1 309 091 ms, about 22 minutes, since the balancing pass `P7-12`), so a
 * wait between two cycles of the slowest blueprint at the slowest speed still falls within it.
 */
export const STATION_CONDITION_HOLD_MS = 30 * 60_000

/**
 * The kinds of condition that the station watches for the journal (roadmap item `P4-07`):
 *
 * - `station_throttled`: the station efficiency factor is below full speed while the station has
 *   a factory job that is not completed (ADR-0007, section 7);
 * - `storage_over_capacity`: the inventory needs more room than the capacity (ADR-0007,
 *   section 8);
 * - `resource_dry`: a resource that a built building burns has no fuel left (ADR-0007,
 *   section 6), one condition per resource;
 * - `factory_blocked`: a factory job is blocked (ADR-0006, section 5), one condition per job,
 *   blueprint and reason.
 */
export const STATION_CONDITION_KINDS = [
  'station_throttled',
  'storage_over_capacity',
  'resource_dry',
  'factory_blocked',
] as const

/** A kind from `STATION_CONDITION_KINDS`. */
export type StationConditionKind = (typeof STATION_CONDITION_KINDS)[number]

/** The station runs its factories below full speed. */
export interface StationThrottledCondition {
  readonly kind: 'station_throttled'
}

/** The station holds more than its storage capacity. */
export interface StorageOverCapacityCondition {
  readonly kind: 'storage_over_capacity'
}

/** A resource that the station burns has run out. */
export interface ResourceDryCondition {
  readonly kind: 'resource_dry'
  /** Resource id in `resources.json`, such as `water`. */
  readonly resourceKey: string
}

/** A factory job is blocked for one reason. */
export interface FactoryBlockedCondition {
  readonly kind: 'factory_blocked'
  /** Id of the building that runs the job. */
  readonly buildingId: string
  /** Building id in `buildings.json`, such as `refinery`. */
  readonly buildingType: string
  /** Blueprint id in `blueprints.json`. */
  readonly blueprintId: string
  /** Why the job cannot start its next cycle. */
  readonly reason: FactoryBlockedReason
}

/** A condition that the station watches, with what tells it apart from the others of its kind. */
export type StationCondition =
  | StationThrottledCondition
  | StorageOverCapacityCondition
  | ResourceDryCondition
  | FactoryBlockedCondition

/**
 * What the station remembers of a condition between two instants, so that the journal of a
 * settle does not depend on where the settle stops (ADR-0003, section 2). A record opens with a
 * warning when its condition begins, and stays while the condition holds. When the condition
 * clears, the record keeps the instant; if the condition comes back within
 * `STATION_CONDITION_HOLD_MS`, the record continues and counts one more occurrence, and otherwise it
 * closes at the end of the hold, with an info entry that sums it up (`station_condition_cleared`).
 */
export interface StationConditionRecord {
  readonly condition: StationCondition
  /** Instant the condition began and the warning was written, in whole milliseconds. */
  readonly openedAt: number
  /** Instant the condition last cleared, or `null` while it holds. */
  readonly clearedAt: number | null
  /** How many times the condition began since `openedAt`, the first time included: at least 1. */
  readonly occurrences: number
}

/** The record list of a station, in ascending order of `stationConditionKey`. */
export type StationConditionRecords = readonly StationConditionRecord[]

/**
 * The identity of a condition: two conditions with the same key are the same condition. The keys
 * also order the records of a state.
 *
 * @example
 * stationConditionKey({ kind: 'resource_dry', resourceKey: 'water' }) // 'resource_dry:water'
 *
 * @param condition A condition.
 * @returns Its key.
 */
export function stationConditionKey(condition: StationCondition): string {
  switch (condition.kind) {
    case 'station_throttled':
    case 'storage_over_capacity':
      return condition.kind
    case 'resource_dry':
      return `resource_dry:${condition.resourceKey}`
    case 'factory_blocked':
      return `factory_blocked:${condition.buildingId}:${condition.blueprintId}:${condition.reason}`
  }
}

/**
 * The instant at which a record that cleared at `clearedAt` closes, unless its condition comes
 * back before.
 *
 * @param clearedAt The instant the condition cleared.
 * @returns `clearedAt + STATION_CONDITION_HOLD_MS`.
 */
export function stationConditionCloseAt(clearedAt: number): number {
  return clearedAt + STATION_CONDITION_HOLD_MS
}

/**
 * The earliest instant at which one of some records closes: the end of the hold of the record that
 * cleared first.
 *
 * @param records Condition records, or their working copies.
 * @returns An instant in whole milliseconds, or `null` while none has cleared.
 */
export function nextConditionCloseAt(
  records: Iterable<{ readonly clearedAt: number | null }>,
): number | null {
  let earliest: number | null = null
  for (const { clearedAt } of records) {
    if (clearedAt !== null && (earliest === null || clearedAt < earliest)) {
      earliest = clearedAt
    }
  }
  return earliest === null ? null : stationConditionCloseAt(earliest)
}

/**
 * Whether a record that closes writes its `station_condition_cleared` entry. The station
 * constraints always do: the player learns that power, storage or a resource is back. A factory
 * block does only when it came back at least once, as the summary of the waits that its one
 * warning stood for; a job that blocked once and then ran on writes no second entry, as before
 * this rule (roadmap item `P3-07`), because the factory panel already shows it running.
 *
 * @param record The record that closes.
 * @returns `true` when the closing writes an entry.
 */
export function writesClearedEntry(record: StationConditionRecord): boolean {
  return record.condition.kind !== 'factory_blocked' || record.occurrences > 1
}

/** The warning entry of each condition kind: what the journal says when the condition begins. */
export type StationConditionWarningEntry =
  StationThrottledEntry | StorageOverCapacityEntry | ResourceDryEntry | FactoryBlockedEntry

/** An entry without its instant, for each member of a union. */
type WithoutInstant<Entry> = Entry extends unknown ? Omit<Entry, 'occurredAt'> : never

/** A warning entry without its instant: what an observation knows of a condition that holds. */
export type StationConditionWarning = WithoutInstant<StationConditionWarningEntry>

/** A condition that holds at an instant, with its key and the warning it writes if it begins. */
export interface ObservedStationCondition {
  readonly key: string
  readonly condition: StationCondition
  readonly warning: StationConditionWarning
}

/**
 * A condition observed with its key, for a kind whose warning carries nothing but the condition:
 * every kind but the throttle (`observedThrottle`).
 *
 * @param condition The condition.
 * @returns The observed condition.
 */
export function observedCondition(
  condition: Exclude<StationCondition, StationThrottledCondition>,
): ObservedStationCondition {
  return { key: stationConditionKey(condition), condition, warning: condition }
}

/** The throttled condition, which is the same object for every station. */
export const STATION_THROTTLED: StationThrottledCondition = { kind: 'station_throttled' }

/** The over-capacity condition, which is the same object for every station. */
export const STORAGE_OVER_CAPACITY: StorageOverCapacityCondition = { kind: 'storage_over_capacity' }

/**
 * The throttled condition with its warning.
 *
 * @param reason Why the station is slow (`stationSlowdownReason`).
 * @param stationPermille The station efficiency factor in whole thousandths, below 1000.
 * @returns The observed condition.
 */
export function observedThrottle(
  reason: SlowdownReason,
  stationPermille: number,
): ObservedStationCondition {
  return {
    key: stationConditionKey(STATION_THROTTLED),
    condition: STATION_THROTTLED,
    warning: { kind: 'station_throttled', reason, stationPermille },
  }
}

/**
 * Every condition that holds on a station at the instant of its state, in the order their warnings
 * are written: the throttle, the storage, the dry resources in resource key order, and the blocked
 * jobs in slot order. The station conditions term (`terms/station-conditions.ts`) reads it at the
 * end of every instant; `FactoryFloor` observes the same conditions on its working copy.
 *
 * @param state The station.
 * @param rules The station rules.
 * @returns The conditions that hold.
 * @throws DomainError `invalid_station_state` when a running job's blueprint is one the rules do
 *   not run in the building (see `removeUnrunnableFactoryJobs`).
 */
export function observeStationConditions(
  state: StationState,
  rules: StationRules,
): ObservedStationCondition[] {
  const conditions: ObservedStationCondition[] = []
  if (state.buildings.some((building) => isUnfinishedJob(building.job))) {
    const efficiency = stationEfficiency(state, rules)
    const reason = stationSlowdownReason(efficiency)
    if (reason !== null) {
      conditions.push(observedThrottle(reason, efficiency.stationPermille))
    }
  }
  if (isStationOverCapacity(state, rules)) {
    conditions.push(observedCondition(STORAGE_OVER_CAPACITY))
  }
  for (const resource of burnedResources(state, rules)) {
    if (resource.dry) {
      conditions.push(
        observedCondition({ kind: 'resource_dry', resourceKey: resource.resourceKey }),
      )
    }
  }
  for (const building of state.buildings) {
    if (building.job?.status === 'blocked') {
      conditions.push(
        observedCondition({
          kind: 'factory_blocked',
          buildingId: building.id,
          buildingType: building.buildingType,
          blueprintId: building.job.blueprintId,
          reason: building.job.blockedReason,
        }),
      )
    }
  }
  return conditions
}

/** Whether a job can still run cycles: it exists and is not `completed`. */
export function isUnfinishedJob(job: { readonly status: string } | null): boolean {
  return job !== null && job.status !== 'completed'
}

/** The working copy of one record. */
interface WatchedRecord {
  readonly key: string
  readonly condition: StationCondition
  readonly openedAt: number
  clearedAt: number | null
  occurrences: number
  /** The last observation that saw the condition hold. */
  seenIn: number
}

/**
 * A mutable working copy of the condition records of a station (roadmap item `P4-07`). At the
 * end of an instant, the caller first closes the records whose hold has ended (`closeDue`), then
 * tells the watch every condition that holds (`beginObservation`, `see` for each, then
 * `endObservation`):
 *
 * - a condition without a record opens one, and `see` answers `true`: its warning is due;
 * - a condition whose record has cleared continues it with one more occurrence, and no warning;
 * - a record whose condition was not seen and still held clears at the instant.
 *
 * The station conditions term runs it on a state at every instant, and `FactoryFloor` runs it at
 * every cycle end of its fast path, so the two give the same records and entries. Nothing outside
 * those holds a watch, so its mutability never leaks.
 */
export class StationConditionWatch {
  private readonly records = new Map<string, WatchedRecord>()
  private round = 0
  private changed = false
  /** The cached answer of `nextCloseAt`, or `undefined` once a record cleared, came back or closed. */
  private closeAt: number | null | undefined = undefined

  private constructor(records: StationConditionRecords) {
    for (const record of records) {
      const key = stationConditionKey(record.condition)
      this.records.set(key, { ...record, key, seenIn: 0 })
    }
  }

  /**
   * Opens a watch on the records of a station.
   *
   * @param records The station's records.
   * @returns The working copy.
   */
  static open(records: StationConditionRecords): StationConditionWatch {
    return new StationConditionWatch(records)
  }

  /**
   * The earliest instant at which a cleared record closes, or `null` while none has cleared.
   *
   * @returns An instant in whole milliseconds.
   */
  nextCloseAt(): number | null {
    if (this.closeAt === undefined) {
      this.closeAt = nextConditionCloseAt(this.records.values())
    }
    return this.closeAt
  }

  /**
   * Closes every cleared record whose hold ends at or before `at`, in the order of their closing
   * instants and then of their keys.
   *
   * @param at The instant being applied.
   * @returns The `station_condition_cleared` entries of the records that write one, each dated at
   *   the end of its hold.
   */
  closeDue(at: number): StationConditionClearedEntry[] {
    const due: WatchedRecord[] = []
    for (const record of this.records.values()) {
      if (record.clearedAt !== null && stationConditionCloseAt(record.clearedAt) <= at) {
        due.push(record)
      }
    }
    due.sort((left, right) => closeOrder(left) - closeOrder(right) || compareKeys(left, right))
    const entries: StationConditionClearedEntry[] = []
    for (const record of due) {
      this.records.delete(record.key)
      this.changed = true
      this.closeAt = undefined
      const closed = toRecord(record)
      if (record.clearedAt !== null && writesClearedEntry(closed)) {
        entries.push({
          kind: 'station_condition_cleared',
          occurredAt: stationConditionCloseAt(record.clearedAt),
          condition: record.condition,
          openedAt: record.openedAt,
          clearedAt: record.clearedAt,
          occurrences: record.occurrences,
        })
      }
    }
    return entries
  }

  /** Starts an observation: the calls of `see` that follow, up to `endObservation`. */
  beginObservation(): void {
    this.round += 1
  }

  /**
   * Tells the watch that a condition holds at `at`.
   *
   * @param key The condition's key (`stationConditionKey`).
   * @param condition The condition.
   * @param at The instant being applied.
   * @returns `true` when the condition began and its record opened, so its warning is due.
   */
  see(key: string, condition: StationCondition, at: number): boolean {
    const record = this.records.get(key)
    if (record === undefined) {
      this.records.set(key, {
        key,
        condition,
        openedAt: at,
        clearedAt: null,
        occurrences: 1,
        seenIn: this.round,
      })
      this.changed = true
      return true
    }
    record.seenIn = this.round
    if (record.clearedAt !== null) {
      record.clearedAt = null
      record.occurrences += 1
      this.changed = true
      this.closeAt = undefined
    }
    return false
  }

  /**
   * Ends an observation: every record whose condition held and was not seen clears at `at`.
   *
   * @param at The instant being applied.
   */
  endObservation(at: number): void {
    for (const record of this.records.values()) {
      if (record.clearedAt === null && record.seenIn !== this.round) {
        record.clearedAt = at
        this.changed = true
        this.closeAt = undefined
      }
    }
  }

  /**
   * One whole instant for the station conditions term: closes the records due at `at`, then
   * observes the given conditions.
   *
   * @param at The instant being applied.
   * @param conditions Every condition that holds at `at` (`observeStationConditions`).
   * @returns The entries of the instant: the closings, then the warnings in observation order.
   */
  observeAt(
    at: number,
    conditions: readonly ObservedStationCondition[],
  ): (StationConditionClearedEntry | StationConditionWarningEntry)[] {
    const entries: (StationConditionClearedEntry | StationConditionWarningEntry)[] =
      this.closeDue(at)
    this.beginObservation()
    for (const { key, condition, warning } of conditions) {
      if (this.see(key, condition, at)) {
        entries.push(conditionWarningEntry(warning, at))
      }
    }
    this.endObservation(at)
    return entries
  }

  /** Whether a record opened, changed or closed since the watch was opened. */
  hasChanged(): boolean {
    return this.changed
  }

  /**
   * The records of the watch.
   *
   * @returns The records in ascending key order.
   */
  toRecords(): StationConditionRecord[] {
    return [...this.records.values()].sort(compareKeys).map(toRecord)
  }
}

/**
 * A warning dated at an instant.
 *
 * @param warning What the observation knows of the condition.
 * @param at The instant the condition began.
 * @returns The journal entry.
 */
export function conditionWarningEntry(
  warning: StationConditionWarning,
  at: number,
): StationConditionWarningEntry {
  return { ...warning, occurredAt: at }
}

function closeOrder(record: WatchedRecord): number {
  return record.clearedAt ?? 0
}

/** Orders conditions by ascending key. */
export function compareKeys(
  left: { readonly key: string },
  right: { readonly key: string },
): number {
  return left.key < right.key ? -1 : left.key > right.key ? 1 : 0
}

function toRecord(record: WatchedRecord): StationConditionRecord {
  return {
    condition: record.condition,
    openedAt: record.openedAt,
    clearedAt: record.clearedAt,
    occurrences: record.occurrences,
  }
}

function invalidRecord(message: string): DomainError<'invalid_station_state'> {
  return new DomainError('invalid_station_state', message)
}

function assertConditionSubject(condition: StationCondition): void {
  switch (condition.kind) {
    case 'station_throttled':
    case 'storage_over_capacity':
      return
    case 'resource_dry':
      if (condition.resourceKey === '') {
        throw invalidRecord('a resource_dry condition names no resource')
      }
      return
    case 'factory_blocked':
      if (
        condition.buildingId === '' ||
        condition.buildingType === '' ||
        condition.blueprintId === ''
      ) {
        throw invalidRecord('a factory_blocked condition names no building or blueprint')
      }
      if (!(FACTORY_BLOCKED_REASONS as readonly string[]).includes(condition.reason)) {
        throw invalidRecord(
          `a factory_blocked condition has the unknown reason ${condition.reason}`,
        )
      }
      return
    default:
      throw invalidRecord(
        `unknown condition kind ${String((condition as { readonly kind: unknown }).kind)}`,
      )
  }
}

/**
 * Checks the condition records of a station: each has a known kind with its subject, whole
 * instants with `openedAt <= clearedAt <= lastSimulatedAt`, and a whole number of occurrences of
 * at least 1, and the records are in strictly ascending key order, so no condition has two.
 *
 * @param records The records.
 * @param lastSimulatedAt The station's `lastSimulatedAt`.
 * @throws DomainError `invalid_station_state` naming the first invariant that does not hold.
 */
export function assertStationConditionRecords(
  records: StationConditionRecords,
  lastSimulatedAt: number,
): void {
  let previousKey: string | null = null
  for (const record of records) {
    assertConditionSubject(record.condition)
    const key = stationConditionKey(record.condition)
    if (previousKey !== null && key <= previousKey) {
      throw invalidRecord(
        `condition records must be in strictly ascending key order, ${key} follows ${previousKey}`,
      )
    }
    previousKey = key
    if (!Number.isSafeInteger(record.openedAt) || record.openedAt > lastSimulatedAt) {
      throw invalidRecord(
        `condition ${key} opened at ${record.openedAt}, not a whole millisecond up to ${lastSimulatedAt}`,
      )
    }
    if (
      record.clearedAt !== null &&
      (!Number.isSafeInteger(record.clearedAt) ||
        record.clearedAt < record.openedAt ||
        record.clearedAt > lastSimulatedAt)
    ) {
      throw invalidRecord(
        `condition ${key} cleared at ${record.clearedAt}, not a whole millisecond from its opening to ${lastSimulatedAt}`,
      )
    }
    if (!Number.isSafeInteger(record.occurrences) || record.occurrences < 1) {
      throw invalidRecord(
        `condition ${key} has ${record.occurrences} occurrences, not a whole number of at least 1`,
      )
    }
  }
}
