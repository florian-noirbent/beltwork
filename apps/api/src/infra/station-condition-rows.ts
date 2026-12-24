import {
  DomainError,
  stationConditionKey,
  type StationCondition,
  type StationConditionRecord,
} from '@beltwork/domain'
import type { stationConditions } from '../db/schema.js'

type StationConditionRow = typeof stationConditions.$inferSelect

type StationConditionColumns = Pick<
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

/** The checks of the table make the branches that throw unreachable. */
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

/** The building type of a blocked job is not stored: the row names the building. */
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
