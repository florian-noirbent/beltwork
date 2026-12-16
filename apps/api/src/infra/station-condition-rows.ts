import {
  DomainError,
  stationConditionKey,
  type StationCondition,
  type StationConditionRecord,
} from '@beltwork/domain'
import type { stationConditions } from '../db/schema.js'

type StationConditionRow = typeof stationConditions.$inferSelect

/** The columns of a `station_conditions` row that store a record, without its keys. */
export type StationConditionColumns = Pick<
  StationConditionRow,
  | 'kind'
  | 'buildingId'
  | 'blueprintKey'
  | 'blockedReason'
  | 'resourceKey'
  | 'openedAt'
  | 'clearedAt'
  | 'occurrences'
>

function invalidRow(message: string): DomainError<'invalid_station_state'> {
  return new DomainError('invalid_station_state', `a stored station condition ${message}`)
}

/**
 * The condition of a row. The checks of the table make the branches that throw unreachable; they
 * are kept so that the types need no assertion.
 */
function conditionFromRow(
  row: StationConditionColumns,
  buildingType: string | null,
): StationCondition {
  switch (row.kind) {
    case 'station_throttled':
    case 'storage_over_capacity':
      return { kind: row.kind }
    case 'resource_dry':
      if (row.resourceKey === null) {
        throw invalidRow('of a dry resource names no resource')
      }
      return { kind: 'resource_dry', resourceKey: row.resourceKey }
    case 'factory_blocked':
      if (
        row.buildingId === null ||
        buildingType === null ||
        row.blueprintKey === null ||
        row.blockedReason === null
      ) {
        throw invalidRow('of a blocked job names no building, blueprint or reason')
      }
      return {
        kind: 'factory_blocked',
        buildingId: row.buildingId,
        buildingType,
        blueprintId: row.blueprintKey,
        reason: row.blockedReason,
      }
  }
}

/**
 * Turns `station_conditions` rows into the condition records of the station aggregate (roadmap
 * item `P4-07`).
 *
 * @param rows Stored records, each with the type of the building it names, if any.
 * @returns The records in ascending key order, the order of `StationState.conditions`.
 * @throws DomainError `invalid_station_state` when a row lacks the subject of its kind.
 */
export function stationConditionsFromRows(
  rows: readonly (StationConditionColumns & { readonly buildingType: string | null })[],
): StationConditionRecord[] {
  return rows
    .map((row) => ({
      condition: conditionFromRow(row, row.buildingType),
      openedAt: row.openedAt.getTime(),
      clearedAt: row.clearedAt === null ? null : row.clearedAt.getTime(),
      occurrences: row.occurrences,
    }))
    .map((record) => ({ record, key: stationConditionKey(record.condition) }))
    .sort((left, right) => (left.key < right.key ? -1 : left.key > right.key ? 1 : 0))
    .map(({ record }) => record)
}

/**
 * The columns of the row of a condition record. The building type of a blocked job is not stored:
 * the row names the building, whose type never changes.
 *
 * @param record A record of the station aggregate.
 * @returns The columns, with `null` in the subject columns that its kind does not use.
 */
export function stationConditionToColumns(record: StationConditionRecord): StationConditionColumns {
  const { condition } = record
  return {
    kind: condition.kind,
    buildingId: condition.kind === 'factory_blocked' ? condition.buildingId : null,
    blueprintKey: condition.kind === 'factory_blocked' ? condition.blueprintId : null,
    blockedReason: condition.kind === 'factory_blocked' ? condition.reason : null,
    resourceKey: condition.kind === 'resource_dry' ? condition.resourceKey : null,
    openedAt: new Date(record.openedAt),
    clearedAt: record.clearedAt === null ? null : new Date(record.clearedAt),
    occurrences: record.occurrences,
  }
}

/**
 * Whether two record lists of the aggregate are equal.
 *
 * @param left Records in key order.
 * @param right Records in key order.
 * @returns `true` when they hold the same conditions with the same instants and occurrences.
 */
export function stationConditionsEqual(
  left: readonly StationConditionRecord[],
  right: readonly StationConditionRecord[],
): boolean {
  return (
    left.length === right.length &&
    left.every((record, index) => {
      const other = right[index]
      return (
        other !== undefined &&
        stationConditionKey(record.condition) === stationConditionKey(other.condition) &&
        record.openedAt === other.openedAt &&
        record.clearedAt === other.clearedAt &&
        record.occurrences === other.occurrences
      )
    })
  )
}
