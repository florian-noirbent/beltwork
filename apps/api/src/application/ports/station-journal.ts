import type { JournalEventType, JournalImportance } from '@beltwork/contracts'

/** One row of the player's journal, as the settle sequence writes it. */
export type StationJournalRecord = {
  /** Journal event type, one of the values the journal route filters on. */
  readonly eventType: JournalEventType
  readonly importance: JournalImportance
  /** Text shown to the player. */
  readonly description: string
  /** Instant of the change, in whole milliseconds since the Unix epoch. */
  readonly occurredAt: number
  /** Details for the client, stored as JSON. */
  readonly metadata: Readonly<Record<string, unknown>>
}

/**
 * Port through which the settle sequence writes the player's journal (step 5 of ADR-0003). The
 * Drizzle adapter is `infra/station-journal.ts`.
 */
export interface StationJournal<TTx> {
  /**
   * Appends journal rows for a station and its owner.
   *
   * @param tx Transaction of the caller, holding the station lock: journal rows are covered by it.
   * @param station The station and its owner.
   * @param records Rows to append, in order. Nothing is written when the list is empty.
   */
  append(
    tx: TTx,
    station: { readonly id: string; readonly playerId: string },
    records: readonly StationJournalRecord[],
  ): Promise<void>
}
