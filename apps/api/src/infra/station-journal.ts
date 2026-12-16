import type { StationJournal, StationJournalRecord } from '../application/ports/station-journal.js'
import type { Tx } from '../db/client.js'
import { playerJournalEntries } from '../db/schema.js'
import { notifyLiveUpdate } from './live-update-channel.js'

/**
 * `StationJournal` over `player_journal_entries`: one row per record, in one insert, announced to
 * the player's live update streams with a `journal` notification (`notifyLiveUpdate`, ADR-0014)
 * that PostgreSQL delivers when the caller's transaction commits.
 */
export class DrizzleStationJournal implements StationJournal<Tx> {
  async append(
    tx: Tx,
    station: { readonly id: string; readonly playerId: string },
    records: readonly StationJournalRecord[],
  ): Promise<void> {
    if (records.length === 0) {
      return
    }

    await tx.insert(playerJournalEntries).values(
      records.map((record) => ({
        playerId: station.playerId,
        stationId: station.id,
        eventType: record.eventType,
        importance: record.importance,
        description: record.description,
        occurredAt: new Date(record.occurredAt),
        metadataJson: record.metadata,
      })),
    )
    await notifyLiveUpdate(tx, { kind: 'journal', playerId: station.playerId })
  }
}
