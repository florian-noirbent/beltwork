import type { StationJournalEntry } from '@beltwork/domain'
import type { GameCatalog } from '@beltwork/game-config'
import { resolveBuildingDisplayName } from './catalog-names.js'
import { toMiningJournalRecord } from './mining-journal-records.js'
import type { StationJournalRecord } from './ports/station-journal.js'

/**
 * Turns a journal entry of the station simulation into the row the player reads: its journal
 * event type, importance, text in the catalog's names, and metadata.
 *
 * A completed construction has the journal event type `station.building.construction.completed.v1`
 * and the metadata of an upgrade to level 1.
 *
 * A completed upgrade keeps the journal event type `station.building.upgrade.finalize.v1`, the
 * value of the journal filter and of the entries written before the settle sequence existed,
 * although no event of that type schedules it any more. The arrival and the return of a mining
 * rig are written by `toMiningJournalRecord`, with the event types of the mining events that
 * wrote them before roadmap item `P5-09`.
 *
 * @example
 * // A storage building that reached level 2 at 18:01.
 * toStationJournalRecord(entry, catalog)
 * // { eventType: 'station.building.upgrade.finalize.v1', importance: 'important',
 * //   description: 'Storage upgraded to level 2!', occurredAt: entry.occurredAt,
 * //   metadata: { building_type: 'storage', level: 2 } }
 *
 * @param entry What the simulation recorded.
 * @param catalog Game catalog, for display names.
 * @returns The journal row, dated at the entry's own instant.
 */
export function toStationJournalRecord(
  entry: StationJournalEntry,
  catalog: GameCatalog,
): StationJournalRecord {
  switch (entry.kind) {
    case 'building_construction_completed':
      return {
        eventType: 'station.building.construction.completed.v1',
        importance: 'important',
        description: `${resolveBuildingDisplayName(catalog, entry.buildingType)} construction completed!`,
        occurredAt: entry.occurredAt,
        metadata: { building_type: entry.buildingType, level: 1 },
      }
    case 'building_upgrade_completed':
      return {
        eventType: 'station.building.upgrade.finalize.v1',
        importance: 'important',
        description: `${resolveBuildingDisplayName(catalog, entry.buildingType)} upgraded to level ${entry.level}!`,
        occurredAt: entry.occurredAt,
        metadata: { building_type: entry.buildingType, level: entry.level },
      }
    case 'mining_rig_arrived':
    case 'mining_rig_returned':
      return toMiningJournalRecord(entry, catalog)
  }
}
