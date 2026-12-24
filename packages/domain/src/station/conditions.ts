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
 * How long a condition must stay cleared before its record closes, so that a wait that comes and
 * goes with the factory cycles writes one warning and one summary. It must be longer than the
 * longest cycle of the config at the efficiency floor (about 22 minutes). It changes only the
 * journal, no outcome.
 */
export const STATION_CONDITION_HOLD_MS = 30 * 60_000

/**
 * What the station watches for the journal, one condition per resource for `resource_dry` and one
 * per job, blueprint and reason for `factory_blocked`.
 */
export const STATION_CONDITION_KINDS = [
  'station_throttled',
  'storage_over_capacity',
  'resource_dry',
  'factory_blocked',
] as const

export type StationConditionKind = (typeof STATION_CONDITION_KINDS)[number]

export interface StationThrottledCondition {
  readonly kind: 'station_throttled'
}

export interface StorageOverCapacityCondition {
  readonly kind: 'storage_over_capacity'
}

export interface ResourceDryCondition {
  readonly kind: 'resource_dry'
  readonly resourceKey: string
}

export interface FactoryBlockedCondition {
  readonly kind: 'factory_blocked'
  readonly buildingId: string
  readonly buildingType: string
  readonly blueprintId: string
  readonly reason: FactoryBlockedReason
}

export type StationCondition =
  | StationThrottledCondition
  | StorageOverCapacityCondition
  | ResourceDryCondition
  | FactoryBlockedCondition

/**
 * What the station remembers of a condition, so that the journal does not depend on where a settle
 * stops (ADR-0003, section 2). A record opens with a warning and stays while the condition holds.
 * It closes once the condition has stayed cleared for `STATION_CONDITION_HOLD_MS`.
 */
export interface StationConditionRecord {
  readonly condition: StationCondition
  /** When the warning was written. */
  readonly openedAt: number
  /** `null` while the condition holds. */
  readonly clearedAt: number | null
  /** Times the condition began since `openedAt`, the first included. */
  readonly occurrences: number
}

/** Ordered by `stationConditionKey`. */
export type StationConditionRecords = readonly StationConditionRecord[]

/** Two conditions with the same key are the same condition. */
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

function stationConditionCloseAt(clearedAt: number): number {
  return clearedAt + STATION_CONDITION_HOLD_MS
}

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
 * A station constraint always writes one. A factory block does only when it came back, as the
 * summary of the waits behind its one warning.
 */
export function writesClearedEntry(record: StationConditionRecord): boolean {
  return record.condition.kind !== 'factory_blocked' || record.occurrences > 1
}

export type StationConditionWarningEntry =
  StationThrottledEntry | StorageOverCapacityEntry | ResourceDryEntry | FactoryBlockedEntry

type WithoutInstant<Entry> = Entry extends unknown ? Omit<Entry, 'occurredAt'> : never

type StationConditionWarning = WithoutInstant<StationConditionWarningEntry>

export interface ObservedStationCondition {
  readonly key: string
  readonly condition: StationCondition
  readonly warning: StationConditionWarning
}

/** For every kind but the throttle, whose warning carries more. */
export function observedCondition(
  condition: Exclude<StationCondition, StationThrottledCondition>,
): ObservedStationCondition {
  return { key: stationConditionKey(condition), condition, warning: condition }
}

export const STATION_THROTTLED: StationThrottledCondition = { kind: 'station_throttled' }

export const STORAGE_OVER_CAPACITY: StorageOverCapacityCondition = { kind: 'storage_over_capacity' }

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
 * The conditions that hold, in warning order: the throttle, the storage, the dry resources by key,
 * the blocked jobs by slot. `FactoryFloor` observes the same conditions on its working copy.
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

export function isUnfinishedJob(job: { readonly status: string } | null): boolean {
  return job !== null && job.status !== 'completed'
}

interface WatchedRecord {
  readonly key: string
  readonly condition: StationCondition
  readonly openedAt: number
  clearedAt: number | null
  occurrences: number
  /** The last observation that saw the condition. */
  seenIn: number
}

/**
 * A mutable copy of the condition records. At the end of an instant, call `closeDue`, then
 * `beginObservation`, `see` for each condition that holds (it answers `true` when a warning is due)
 * and `endObservation`. The station conditions term and the fast path of `FactoryFloor` both use
 * it, so they give the same records.
 */
export class StationConditionWatch {
  private readonly records = new Map<string, WatchedRecord>()
  private round = 0
  private changed = false
  /** `undefined` when it must be computed again. */
  private closeAt: number | null | undefined = undefined

  private constructor(records: StationConditionRecords) {
    for (const record of records) {
      const key = stationConditionKey(record.condition)
      this.records.set(key, { ...record, key, seenIn: 0 })
    }
  }

  static open(records: StationConditionRecords): StationConditionWatch {
    return new StationConditionWatch(records)
  }

  /** `null` while none has cleared. */
  nextCloseAt(): number | null {
    if (this.closeAt === undefined) {
      this.closeAt = nextConditionCloseAt(this.records.values())
    }
    return this.closeAt
  }

  /** In the order of their closing instants, then of their keys. */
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

  beginObservation(): void {
    this.round += 1
  }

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

  endObservation(at: number): void {
    for (const record of this.records.values()) {
      if (record.clearedAt === null && record.seenIn !== this.round) {
        record.clearedAt = at
        this.changed = true
        this.closeAt = undefined
      }
    }
  }

  /** Closes the records due at `at` first. */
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

  hasChanged(): boolean {
    return this.changed
  }

  toRecords(): StationConditionRecord[] {
    return [...this.records.values()].sort(compareKeys).map(toRecord)
  }
}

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

/** The records must be in strictly ascending key order, so no condition has two. */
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
