import type {
  FactoryBatchFinishedEntry,
  FactoryBlockedEntry,
  FactoryBlockedReason,
} from '@beltwork/domain'
import type { GameCatalog } from '@beltwork/game-config'
import { resolveBlueprintDisplayName, resolveBuildingDisplayName } from './catalog-names.js'
import type { StationJournalRecord } from './ports/station-journal.js'

/** The end of the text of a blocked entry, by reason. */
const BLOCKED_REASON_TEXT: Readonly<Record<FactoryBlockedReason, string>> = {
  missing_inputs: 'missing inputs',
  storage_full: 'storage is full',
}

/**
 * Turns a journal entry of a factory change into the row the player reads: its journal event
 * type, importance, text in the catalog's names, and metadata. A batch that finishes is
 * `important`, like a completed upgrade; a job that becomes blocked is a `warning`, since the
 * factory waits for the player. A building type or a blueprint that left the config is named by
 * its id.
 *
 * @example
 * // A refinery whose job of Metal Plating ran out of metals at 18:01.
 * toFactoryJournalRecord(entry, catalog)
 * // { eventType: 'station.factory.blocked.v1', importance: 'warning',
 * //   description: 'Refinery stopped Metal Plating: missing inputs.', occurredAt: entry.occurredAt,
 * //   metadata: { building_id: 'b-1', building_type: 'refinery',
 * //               blueprint_id: 'refine_metal_plates', reason: 'missing_inputs' } }
 *
 * @param entry What the simulation recorded.
 * @param catalog Game catalog, for display names.
 * @returns The journal row, dated at the entry's own instant.
 */
export function toFactoryJournalRecord(
  entry: FactoryBatchFinishedEntry | FactoryBlockedEntry,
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
