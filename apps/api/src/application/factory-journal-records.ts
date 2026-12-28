import type {
  FactoryBatchFinishedEntry,
  FactoryBlockedEntry,
  FactoryFirstCycleFinishedEntry,
} from '@beltwork/domain'
import type { GameCatalog } from '@beltwork/game-config'
import { resolveBlueprintDisplayName, resolveBuildingDisplayName } from './catalog-names.js'
import { BLOCKED_REASON_TEXT } from './condition-journal-records.js'
import type { StationJournalRecord } from './ports/station-journal.js'

/** A building type or a blueprint that left the config is named by its id. */
export function toFactoryJournalRecord(
  entry: FactoryBatchFinishedEntry | FactoryBlockedEntry | FactoryFirstCycleFinishedEntry,
  catalog: GameCatalog,
): StationJournalRecord {
  const building = resolveBuildingDisplayName(catalog, entry.buildingType)
  const blueprint = resolveBlueprintDisplayName(catalog, entry.blueprintId)
  const job = {
    building_id: entry.buildingId,
    building_type: entry.buildingType,
    blueprint_id: entry.blueprintId,
  }
  switch (entry.kind) {
    case 'factory_first_cycle_finished':
      return {
        eventType: 'station.factory.first_cycle.finished.v1',
        importance: 'info',
        description: `${building} finished its first cycle of ${blueprint}.`,
        occurredAt: entry.occurredAt,
        metadata: job,
      }
    case 'factory_batch_finished':
      return {
        eventType: 'station.factory.batch.finished.v1',
        importance: 'important',
        description: `${building} finished its batch of ${blueprint}: ${entry.cyclesCompleted} ${
          entry.cyclesCompleted === 1 ? 'cycle' : 'cycles'
        }.`,
        occurredAt: entry.occurredAt,
        metadata: { ...job, cycles_completed: entry.cyclesCompleted },
      }
    case 'factory_blocked':
      return {
        eventType: 'station.factory.blocked.v1',
        importance: 'warning',
        description: `${building} stopped ${blueprint}: ${BLOCKED_REASON_TEXT[entry.reason]}.`,
        occurredAt: entry.occurredAt,
        metadata: { ...job, reason: entry.reason },
      }
  }
}
