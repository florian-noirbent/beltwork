import type { MiningArrivalOutcome, MiningJournalEntry, MiningReturnReason } from '@beltwork/domain'
import type { GameCatalog } from '@beltwork/game-config'
import { formatJournalResourceList } from './catalog-names.js'
import type { StationJournalRecord } from './ports/station-journal.js'

const ARRIVAL_JOURNAL: Readonly<
  Record<MiningArrivalOutcome, Pick<StationJournalRecord, 'importance' | 'description'>>
> = {
  started_mining: { importance: 'info', description: 'Mining rig arrived at destination' },
  occupied_destination: {
    importance: 'warning',
    description:
      'Mining rig turned back: another rig was already mining the asteroid. It comes home empty.',
  },
  depleted_destination: {
    importance: 'warning',
    description: 'Mining rig arrived at a depleted destination!',
  },
}

const DROPPED_TRIP_CAUSES: Readonly<
  Record<Extract<MiningJournalEntry, { kind: 'mining_trip_dropped' }>['reason'], string>
> = {
  asteroid_exhausted: 'the asteroid has no units left',
  asteroid_has_rig: 'another of your rigs is on the asteroid',
  asteroid_not_found: 'the asteroid no longer exists',
  scan_required: 'the asteroid is not scanned',
  storage_full: 'the storage is over its capacity',
  insufficient_power: 'the station lacks the power to launch a rig',
  no_available_mining_rig: 'no rig is free',
}

function returnDescription(returnReason: MiningReturnReason | null, resources: string): string {
  switch (returnReason) {
    case 'asteroid_depleted':
      return `Mining rig returned after depleting the asteroid with ${resources}!`
    case 'cargo_full':
      return `Mining rig returned with full cargo: ${resources}!`
    default:
      return `Mining rig returned with ${resources}!`
  }
}

export function toMiningJournalRecord(
  entry: MiningJournalEntry,
  catalog: GameCatalog,
): StationJournalRecord {
  switch (entry.kind) {
    case 'mining_rig_arrived':
      return {
        eventType: 'station.mining.rig.arrived.v1',
        ...ARRIVAL_JOURNAL[entry.outcome],
        occurredAt: entry.occurredAt,
        metadata: {
          operation_id: entry.operationId,
          asteroid_id: entry.asteroidId,
          outcome: entry.outcome,
        },
      }
    case 'mining_rig_returned':
      return {
        eventType: 'station.mining.rig.returned.v1',
        importance: 'important',
        description: returnDescription(
          entry.returnReason,
          formatJournalResourceList(catalog, entry.cargo),
        ),
        occurredAt: entry.occurredAt,
        metadata: {
          operation_id: entry.operationId,
          asteroid_id: entry.asteroidId,
          return_reason: entry.returnReason,
          resources: [...entry.cargo].map(([resourceKey, amount]) => ({
            resource_key: resourceKey,
            amount,
          })),
        },
      }
    case 'mining_trip_dropped':
      return {
        eventType: 'station.mining.trip.dropped.v1',
        importance: 'warning',
        description: `A queued mining trip was dropped: ${DROPPED_TRIP_CAUSES[entry.reason]}.`,
        occurredAt: entry.occurredAt,
        metadata: { asteroid_id: entry.asteroidId, reason: entry.reason },
      }
  }
}
