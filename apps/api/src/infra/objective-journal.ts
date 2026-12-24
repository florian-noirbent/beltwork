import { eq, sql, type SQL, type SQLWrapper } from 'drizzle-orm'
import type {
  JournalEntryMatch,
  ObjectiveJournalReader,
} from '../application/ports/objective-journal.js'
import type { Database } from '../db/client.js'
import { playerJournalEntries, players } from '../db/schema.js'

/** The columns of `player_journal_entries` that a match reads, under the name of the caller's row. */
type JournalRowColumns = Readonly<Record<'eventType' | 'metadata', SQLWrapper>>

/**
 * The journal row of the subqueries, by an alias of its own. Inside a select list Drizzle writes a
 * column without its table, where `id` would name the journal's own column, so the subqueries
 * name every column through this alias and the player's through `players`.
 */
const entry = {
  table: sql`${playerJournalEntries} as objective_entry`,
  occurredAt: sql.raw('objective_entry.occurred_at'),
  playerId: sql.raw('objective_entry.player_id'),
  eventType: sql.raw('objective_entry.event_type'),
  metadata: sql.raw('objective_entry.metadata_json'),
} as const

/**
 * The condition of one match on a row of `player_journal_entries`: the event type, the metadata
 * that contains `metadataEquals` (`@>`), and a JSON number of at least the bound for every key of
 * `metadataAtLeast`. The `case` reads the number only when the value is one, so a row that holds
 * text there does not match instead of failing the cast.
 */
export function journalMatchCondition(row: JournalRowColumns, match: JournalEntryMatch): SQL {
  const conditions = [
    sql`${row.eventType} = ${match.eventType}`,
    sql`${row.metadata} @> ${JSON.stringify(match.metadataEquals)}::jsonb`,
    ...Object.entries(match.metadataAtLeast).map(
      ([key, bound]) =>
        sql`(case when jsonb_typeof(${row.metadata} -> ${key}::text) = 'number' then (${row.metadata} ->> ${key}::text)::numeric end) >= ${bound}`,
    ),
  ]
  return sql.join(conditions, sql` and `)
}

/**
 * `ObjectiveJournalReader` over `player_journal_entries`, in one statement whatever the number of
 * matches: the player's row of `players` with one scalar subquery per match, the `min` of the
 * `occurred_at` of the player's entries that match (read with the index
 * `player_journal_entries_player_type_occurred_idx`). A player that does not exist matches nothing.
 *
 * It holds the client it reads with, and no state of its own.
 */
export class DrizzleObjectiveJournal implements ObjectiveJournalReader {
  /**
   * @param db Client the statement runs on, outside any transaction of the caller.
   */
  constructor(private readonly db: Database) {}

  async firstMatchedAt(
    playerId: string,
    matches: readonly JournalEntryMatch[],
  ): Promise<(number | null)[]> {
    if (matches.length === 0) {
      return []
    }

    const fields = Object.fromEntries(
      matches.map((match, index) => [
        `match${String(index)}`,
        sql`(select min(${entry.occurredAt}) from ${entry.table} where ${entry.playerId} = ${players}.${sql.identifier(players.id.name)} and ${journalMatchCondition(entry, match)})`.mapWith(
          playerJournalEntries.occurredAt,
        ),
      ]),
    )
    const [row] = await this.db.select(fields).from(players).where(eq(players.id, playerId))

    return matches.map((_match, index) => {
      const at: unknown = row?.[`match${String(index)}`]
      return at instanceof Date ? at.getTime() : null
    })
  }
}
