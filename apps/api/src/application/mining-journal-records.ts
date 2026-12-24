import type { MiningArrivalOutcome, MiningJournalEntry, MiningReturnReason } from '@beltwork/domain'
import type { GameCatalog } from '@beltwork/game-config'
import { formatJournalResourceList } from './catalog-names.js'
import type { StationJournalRecord } from './ports/station-journal.js'

const ARRIVAL_JOURNAL: Readonly<
  Record<MiningArrivalOutcome, Pick<StationJournalRecord, 'importance' | 'description'>>
> = {
  started_mining: { importance: 'info', description: 'Mining rig arrived at destination' },
  depleted_destination: {
    importance: 'warning',
    description: 'Mining rig arrived at a depleted destination!',
  },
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
  }
}
