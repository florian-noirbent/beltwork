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

const SLOWDOWN_REASON_TEXT: Readonly<Record<SlowdownReason, string>> = {
  low_power: 'low power',
  too_hot: 'too hot',
  no_water: 'life support has no water',
}

export const BLOCKED_REASON_TEXT: Readonly<Record<FactoryBlockedReason, string>> = {
  missing_inputs: 'missing inputs',
  storage_full: 'storage is full',
}

/** The warning and the summary of a condition share the type. */
const CONDITION_EVENT_TYPE: Readonly<Record<StationCondition['kind'], JournalEventType>> = {
  station_throttled: 'station.constraint.slowdown.v1',
  storage_over_capacity: 'station.constraint.over_capacity.v1',
  resource_dry: 'station.constraint.supply.v1',
  factory_blocked: 'station.factory.blocked.v1',
}

/** For the text of a factory's summary. */
const HOLD_MINUTES = STATION_CONDITION_HOLD_MS / 60_000

function percentOf(permille: number): string {
  return `${(permille / 10).toFixed(1)}%`
}

/** Empty for one occurrence. */
function timesText(occurrences: number, verb: string): string {
  return occurrences > 1 ? ` It ${verb} ${occurrences} times since the first warning.` : ''
}

/** A resource that left the config is named by its id. */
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
          hold_minutes: HOLD_MINUTES,
        },
      }
  }
}

/** The event type is the one of the condition's warning, so the journal filter shows both. */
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
