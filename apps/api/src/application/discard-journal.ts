import type { GameCatalog } from '@beltwork/game-config'
import { resolveResourceDisplayName } from './catalog-names.js'
import type { StationJournalRecord } from './ports/station-journal.js'

/**
 * The journal row of a discard, `station.inventory.discarded.v1` (`info`), so that goods that left
 * the station for nothing can be traced.
 *
 * @example
 * discardJournalRecord({ resourceKey: 'metals', amount: 200, discardedAt }, catalog).description
 * // 'Discarded Metals x200.'
 *
 * @param discard The resource, the units that left the inventory and the instant of the command.
 * @param catalog Game catalog, for the display name.
 * @returns The journal row.
 */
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
