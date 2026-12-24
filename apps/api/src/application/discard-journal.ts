import type { GameCatalog } from '@beltwork/game-config'
import { resolveResourceDisplayName } from './catalog-names.js'
import type { StationJournalRecord } from './ports/station-journal.js'

/** Lets goods that left the station for nothing be traced. */
export function discardJournalRecord(
  discard: {
    readonly resourceKey: string
    readonly amount: number
    readonly discardedAt: number
  },
  catalog: GameCatalog,
): StationJournalRecord {
  const name = resolveResourceDisplayName(catalog, discard.resourceKey)
  return {
    eventType: 'station.inventory.discarded.v1',
    importance: 'info',
    description: `Discarded ${name} x${discard.amount}.`,
    occurredAt: discard.discardedAt,
    metadata: { resource_key: discard.resourceKey, amount: discard.amount },
  }
}
