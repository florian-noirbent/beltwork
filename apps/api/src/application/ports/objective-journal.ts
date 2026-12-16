import type { JournalEventType } from '@beltwork/contracts'

/**
 * Which journal entries complete an objective: entries of `eventType` whose metadata holds every
 * value of `metadataEquals` as is, and a number of at least the value of each key of
 * `metadataAtLeast`. An entry whose metadata lacks a key, or holds a value of another JSON type
 * there, does not match.
 */
export type JournalEntryMatch = {
  readonly eventType: JournalEventType
  readonly metadataEquals: Readonly<Record<string, string>>
  readonly metadataAtLeast: Readonly<Record<string, number>>
}

/**
 * Port of the read model of the guided first session (roadmap item `P8-01`): it finds, in one
 * player's journal, the first entry that each match names. The Drizzle adapter is
 * `infra/objective-journal.ts`. It reads the journal as written, takes no lock and settles no
 * station, so an objective is done once the settle that writes its entry has run.
 */
export interface ObjectiveJournalReader {
  /**
   * Finds the earliest entry of a player's journal for each match.
   *
   * @param playerId The player whose journal is read.
   * @param matches What to look for.
   * @returns One value per match, in the order of `matches`: the `occurred_at` of the earliest
   *   matching entry in milliseconds since the Unix epoch, or `null` when no entry matches.
   */
  firstMatchedAt(
    playerId: string,
    matches: readonly JournalEntryMatch[],
  ): Promise<(number | null)[]>
}
