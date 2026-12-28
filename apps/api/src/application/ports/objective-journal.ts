import type { JournalEventType } from '@beltwork/contracts'

/**
 * Which journal entries complete an objective: entries of one of `eventTypes` whose metadata holds every
 * value of `metadataEquals` as is, and a number of at least the value of each key of
 * `metadataAtLeast`. An entry whose metadata lacks a key, or holds a value of another JSON type
 * there, does not match.
 */
export type JournalEntryMatch = {
  readonly eventTypes: readonly JournalEventType[]
  readonly metadataEquals: Readonly<Record<string, string>>
  readonly metadataAtLeast: Readonly<Record<string, number>>
}

/**
 * Port of the read model of the guided first session: it finds, in one player's journal, the first
 * entry that each match names. The Drizzle adapter is `infra/objective-journal.ts`. It reads the
 * journal as written, takes no lock and settles no station, so an objective is done once the settle
 * that writes its entry has run.
 */
export interface ObjectiveJournalReader {
  /** Finds the earliest entry of a player's journal for each match. */
  firstMatchedAt(
    playerId: string,
    matches: readonly JournalEntryMatch[],
  ): Promise<(number | null)[]>
}
