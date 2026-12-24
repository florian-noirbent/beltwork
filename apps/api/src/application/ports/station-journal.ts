import type { JournalEventType, JournalImportance } from '@beltwork/contracts'

export type StationJournalRecord = {
  readonly eventType: JournalEventType
  readonly importance: JournalImportance
  readonly description: string
  readonly occurredAt: number
  readonly metadata: Readonly<Record<string, unknown>>
}

export interface StationJournal<TTx> {
  append(
    tx: TTx,
    station: { readonly id: string; readonly playerId: string },
    records: readonly StationJournalRecord[],
  ): Promise<void>
}
