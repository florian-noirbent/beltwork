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
import { vipEndedRecord } from './vip-journal.js'

/**
 * Turns an entry of the station simulation into the row the player reads. A hub that left the
 * config is named by its id.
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
    case 'help_trip_returned':
      return {
        eventType: 'station.help.returned.v1',
        importance: 'important',
        description: 'Freighter returned from delivering a help crate.',
        occurredAt: entry.occurredAt,
        metadata: { trip_id: entry.tripId, help_request_id: entry.helpRequestId },
      }
    case 'help_crate_received':
      return {
        eventType: 'station.help.received.v1',
        importance: 'important',
        description: `Help crate${entry.senderName === null ? '' : ` from ${entry.senderName}`} arrived: ${formatJournalResourceList(catalog, entry.cargo)}.`,
        occurredAt: entry.occurredAt,
        metadata: {
          help_request_id: entry.helpRequestId,
          sender_name: entry.senderName,
          resources: [...entry.cargo].map(([resourceKey, amount]) => ({
            resource_key: resourceKey,
            amount,
          })),
        },
      }
    case 'station_arrived':
      return {
        eventType: 'station.drift.arrived.v1',
        importance: 'important',
        description: 'The station arrived at the end of its course and parked.',
        occurredAt: entry.occurredAt,
        metadata: { x: entry.position.x, y: entry.position.y },
      }
    case 'vip_ended':
      return vipEndedRecord(entry.occurredAt)
    case 'mining_rig_arrived':
    case 'mining_rig_returned':
    case 'mining_trip_dropped':
      return toMiningJournalRecord(entry, catalog)
    case 'factory_first_cycle_finished':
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
