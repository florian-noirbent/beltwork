import {
  STATION_CONDITION_HOLD_MS,
  type FactoryBlockedReason,
  type ResourceDryEntry,
  type SlowdownReason,
  type StationCondition,
  type StationConditionClearedEntry,
  type StationThrottledEntry,
  type StorageOverCapacityEntry,
} from '@beltwork/domain'
import type { JournalEventType } from '@beltwork/contracts'
import type { GameCatalog } from '@beltwork/game-config'
import {
  resolveBlueprintDisplayName,
  resolveBuildingDisplayName,
  resolveResourceDisplayName,
} from './catalog-names.js'
import type { StationJournalRecord } from './ports/station-journal.js'

/** The end of the text of a slowed station, by reason, as the status bar words it. */
const SLOWDOWN_REASON_TEXT: Readonly<Record<SlowdownReason, string>> = {
  low_power: 'low power',
  too_hot: 'too hot',
  no_water: 'life support has no water',
}

/** The end of the text of a blocked factory job, by reason. */
export const BLOCKED_REASON_TEXT: Readonly<Record<FactoryBlockedReason, string>> = {
  missing_inputs: 'missing inputs',
  storage_full: 'storage is full',
}

/** The journal event type of each watched condition: its warning and its summary share it. */
const CONDITION_EVENT_TYPE: Readonly<Record<StationCondition['kind'], JournalEventType>> = {
  station_throttled: 'station.constraint.slowdown.v1',
  storage_over_capacity: 'station.constraint.over_capacity.v1',
  resource_dry: 'station.constraint.supply.v1',
  factory_blocked: 'station.factory.blocked.v1',
}

/** The hold of a condition in whole minutes, for the text of a factory's summary. */
const HOLD_MINUTES = STATION_CONDITION_HOLD_MS / 60_000

/** A station efficiency factor in whole thousandths as a percentage with one decimal. */
function percentOf(permille: number): string {
  return `${(permille / 10).toFixed(1)}%`
}

/** How often a summarised condition began, as the end of its summary, or nothing for once. */
function timesText(occurrences: number, verb: string): string {
  return occurrences > 1 ? ` It ${verb} ${occurrences} times since the first warning.` : ''
}

/**
 * Turns the warning of a station constraint into the row the player reads (roadmap item
 * `P4-07`): a station that runs its factories below full speed, storage over capacity, or a burned
 * resource that ran out. Each is a `warning`, since the player can act on it. The warning of a
 * blocked factory job is `toFactoryJournalRecord`'s. A resource that left the config is named by
 * its id.
 *
 * @example
 * // The station began to run its factories at 51.7% at 18:01, because it is too hot.
 * toConstraintWarningJournalRecord(entry, catalog)
 * // { eventType: 'station.constraint.slowdown.v1', importance: 'warning',
 * //   description: 'Factories slowed to 51.7% speed: too hot.', occurredAt: entry.occurredAt,
 * //   metadata: { reason: 'too_hot', station_permille: 517 } }
 *
 * @param entry What the simulation recorded.
 * @param catalog Game catalog, for display names.
 * @returns The journal row, dated at the entry's own instant.
 */
export function toConstraintWarningJournalRecord(
  entry: StationThrottledEntry | StorageOverCapacityEntry | ResourceDryEntry,
  catalog: GameCatalog,
): StationJournalRecord {
  switch (entry.kind) {
    case 'station_throttled':
      return {
        eventType: CONDITION_EVENT_TYPE.station_throttled,
        importance: 'warning',
        description: `Factories slowed to ${percentOf(entry.stationPermille)} speed: ${SLOWDOWN_REASON_TEXT[entry.reason]}.`,
        occurredAt: entry.occurredAt,
        metadata: { reason: entry.reason, station_permille: entry.stationPermille },
      }
    case 'storage_over_capacity':
      return {
        eventType: CONDITION_EVENT_TYPE.storage_over_capacity,
        importance: 'warning',
        description:
          'Storage is over capacity: factories and mining launches wait until there is room.',
        occurredAt: entry.occurredAt,
        metadata: {},
      }
    case 'resource_dry':
      return {
        eventType: CONDITION_EVENT_TYPE.resource_dry,
        importance: 'warning',
        description: `The station ran out of ${resolveResourceDisplayName(catalog, entry.resourceKey)}.`,
        occurredAt: entry.occurredAt,
        metadata: { resource_key: entry.resourceKey },
      }
  }
}

/**
 * The text and the metadata of the subject of a condition: what the summary of each kind says. A
 * throttle also clears when no factory job is left to run, at a factor still below full speed, and
 * a factory's waits also end when its job is stopped or replaced, so the texts say only that the
 * condition ended, not that the station is at full speed or that the job runs.
 */
function clearedText(
  condition: StationCondition,
  occurrences: number,
  catalog: GameCatalog,
): { description: string; metadata: Record<string, unknown> } {
  switch (condition.kind) {
    case 'station_throttled':
      return {
        description: `Factories are no longer slowed down.${timesText(occurrences, 'slowed down')}`,
        metadata: {},
      }
    case 'storage_over_capacity':
      return {
        description: `Storage is back within capacity.${timesText(occurrences, 'went over')}`,
        metadata: {},
      }
    case 'resource_dry':
      return {
        description: `The station has ${resolveResourceDisplayName(catalog, condition.resourceKey)} again.${timesText(occurrences, 'ran out')}`,
        metadata: { resource_key: condition.resourceKey },
      }
    case 'factory_blocked':
      return {
        description: `${resolveBuildingDisplayName(catalog, condition.buildingType)} stopped ${resolveBlueprintDisplayName(catalog, condition.blueprintId)} ${occurrences} times for ${BLOCKED_REASON_TEXT[condition.reason]}; the last wait ended ${HOLD_MINUTES} minutes ago.`,
        metadata: {
          building_id: condition.buildingId,
          building_type: condition.buildingType,
          blueprint_id: condition.blueprintId,
          reason: condition.reason,
        },
      }
  }
}

/**
 * Turns the summary of a watched condition into the row the player reads (roadmap item `P4-07`):
 * the condition stayed cleared for the hold, so its record closed. It is `info`, and has the event
 * type of the condition's warning, so the journal filter shows the two together. The text says how
 * often the condition began since its warning when it came back at least once; a factory block is
 * summarised only then.
 *
 * @example
 * // Storage went over capacity 3 times from 09:00 and was last back within it at 11:12.
 * toConditionClearedJournalRecord(entry, catalog)
 * // { eventType: 'station.constraint.over_capacity.v1', importance: 'info',
 * //   description: 'Storage is back within capacity. It went over 3 times since the first warning.',
 * //   occurredAt: entry.occurredAt,
 * //   metadata: { condition: 'storage_over_capacity', opened_at: '…T09:00:00.000Z',
 * //               cleared_at: '…T11:12:00.000Z', occurrences: 3 } }
 *
 * @param entry What the simulation recorded.
 * @param catalog Game catalog, for display names.
 * @returns The journal row, dated at the end of the hold.
 */
export function toConditionClearedJournalRecord(
  entry: StationConditionClearedEntry,
  catalog: GameCatalog,
): StationJournalRecord {
  const { description, metadata } = clearedText(entry.condition, entry.occurrences, catalog)
  return {
    eventType: CONDITION_EVENT_TYPE[entry.condition.kind],
    importance: 'info',
    description,
    occurredAt: entry.occurredAt,
    metadata: {
      condition: entry.condition.kind,
      ...metadata,
      opened_at: new Date(entry.openedAt).toISOString(),
      cleared_at: new Date(entry.clearedAt).toISOString(),
      occurrences: entry.occurrences,
    },
  }
}
