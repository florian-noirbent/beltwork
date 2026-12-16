import type { StationJournalEntry } from '@beltwork/domain'
import type { GameCatalog } from '@beltwork/game-config'
import {
  formatJournalResourceList,
  resolveBuildingDisplayName,
  resolveHubDisplayName,
} from './catalog-names.js'
import {
  toConditionClearedJournalRecord,
  toConstraintWarningJournalRecord,
} from './condition-journal-records.js'
import { toFactoryJournalRecord } from './factory-journal-records.js'
import { toMiningJournalRecord } from './mining-journal-records.js'
import type { StationJournalRecord } from './ports/station-journal.js'

/**
 * Turns a journal entry of the station simulation into the row the player reads: its journal
 * event type, importance, text in the catalog's names, and metadata.
 *
 * A completed construction has the journal event type `station.building.construction.completed.v1`
 * and the metadata of an upgrade to level 1.
 *
 * A trade trip writes `station.trade.trip.arrived.v1` when its freighter reaches the hub, with the
 * credits moved from transit to the wallet, and `station.trade.trip.returned.v1` when it is home,
 * with the goods that entered the inventory. The arrival is `info` and is written also when the
 * trip left nothing in transit, so every step of a trip is in the journal; the return is
 * `important`, like the return of a mining rig. A hub that left the config is named by its id.
 *
 * A delivery trip writes `station.contract.reward.received.v1` (`info`) when its freighter meets
 * the cycler, with the reward moved from transit to the wallet, and
 * `station.contract.delivery.returned.v1` (`important`) when the freighter is home, empty and free
 * for the next trip, like the return of a trip to a hub.
 *
 * A completed upgrade keeps the journal event type `station.building.upgrade.finalize.v1`, the
 * value of the journal filter and of the entries written before the settle sequence existed,
 * although no event of that type schedules it any more. The arrival and the return of a mining
 * rig are written by `toMiningJournalRecord`, with the event types of the mining events that
 * wrote them before roadmap item `P5-09`. A factory batch that finishes and a factory job that
 * becomes blocked are written by `toFactoryJournalRecord`, with the event types
 * `station.factory.batch.finished.v1` and `station.factory.blocked.v1`. The warnings of the station
 * constraints (a slowdown, storage over capacity, a resource that ran out) are written by
 * `toConstraintWarningJournalRecord`, and the summary of a watched condition whose record closed by
 * `toConditionClearedJournalRecord` (roadmap item `P4-07`).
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
    case 'trade_trip_arrived': {
      const hub = resolveHubDisplayName(catalog, entry.hubId)
      return {
        eventType: 'station.trade.trip.arrived.v1',
        importance: 'info',
        description:
          entry.releasedCredits > 0
            ? `Freighter reached ${hub}: ${entry.releasedCredits} credits moved to the wallet.`
            : `Freighter reached ${hub}.`,
        occurredAt: entry.occurredAt,
        metadata: {
          trip_id: entry.tripId,
          hub_id: entry.hubId,
          released_credits: entry.releasedCredits,
        },
      }
    }
    case 'trade_trip_returned': {
      const hub = resolveHubDisplayName(catalog, entry.hubId)
      const goods = formatJournalResourceList(catalog, entry.cargo)
      return {
        eventType: 'station.trade.trip.returned.v1',
        importance: 'important',
        description:
          goods === ''
            ? `Freighter returned from ${hub}.`
            : `Freighter returned from ${hub} with ${goods}.`,
        occurredAt: entry.occurredAt,
        metadata: {
          trip_id: entry.tripId,
          hub_id: entry.hubId,
          resources: [...entry.cargo].map(([resourceKey, amount]) => ({
            resource_key: resourceKey,
            amount,
          })),
        },
      }
    }
    case 'delivery_trip_arrived':
      return {
        eventType: 'station.contract.reward.received.v1',
        importance: 'info',
        description: `Freighter met the Aldrin Cycler: ${entry.rewardCredits} credits of contract rewards moved to the wallet.`,
        occurredAt: entry.occurredAt,
        metadata: {
          trip_id: entry.tripId,
          contract_week_id: entry.contractWeekId,
          reward_credits: entry.rewardCredits,
        },
      }
    case 'delivery_trip_returned':
      return {
        eventType: 'station.contract.delivery.returned.v1',
        importance: 'important',
        description: 'Freighter returned from the Aldrin Cycler.',
        occurredAt: entry.occurredAt,
        metadata: { trip_id: entry.tripId, contract_week_id: entry.contractWeekId },
      }
    case 'mining_rig_arrived':
    case 'mining_rig_returned':
      return toMiningJournalRecord(entry, catalog)
    case 'factory_batch_finished':
    case 'factory_blocked':
      return toFactoryJournalRecord(entry, catalog)
    case 'station_throttled':
    case 'storage_over_capacity':
    case 'resource_dry':
      return toConstraintWarningJournalRecord(entry, catalog)
    case 'station_condition_cleared':
      return toConditionClearedJournalRecord(entry, catalog)
  }
}
