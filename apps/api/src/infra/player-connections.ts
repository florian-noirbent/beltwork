import { and, count, eq, gte, lt, ne, notExists, sql } from 'drizzle-orm'
import type { PlayerActivity } from '../application/ports/player-activity.js'
import type { Database, Tx } from '../db/client.js'
import { botPlayers, playerConnectionDays, players } from '../db/schema.js'

export type PlayerConnection = {
  playerId: string
  at: Date
  /** The least time between two writes on one UTC day. */
  throttleSeconds: number
  /** The least gap that makes the connection a return after an absence. */
  minAbsenceSeconds: number
}

/**
 * Whether a connection needs no write: the last one is within the throttle and on the same UTC day.
 * The condition of `recordPlayerConnection`, on a `last_seen_at` that was already read.
 */
export function isConnectionRecorded(
  lastSeenAt: Date | null,
  { at, throttleSeconds }: Pick<PlayerConnection, 'at' | 'throttleSeconds'>,
): boolean {
  return (
    lastSeenAt !== null &&
    lastSeenAt.getTime() >= at.getTime() - throttleSeconds * 1000 &&
    utcDay(lastSeenAt) >= utcDay(at)
  )
}

/**
 * Records a connection of a player in one statement (ADR-0011, section 5).
 *
 * - `last_seen_at` never moves back. It is written at most once per throttle, but always on the
 *   first connection of a UTC day, which also inserts the row of that day.
 * - After an absence, `away_since` becomes the previous `last_seen_at`, unless a summary is already
 *   waiting, so that one summary covers both absences.
 */
export async function recordPlayerConnection(
  db: Database | Tx,
  connection: PlayerConnection,
): Promise<void> {
  const at = connection.at
  const day = utcDay(at)
  const throttledBefore = new Date(at.getTime() - connection.throttleSeconds * 1000)
  const awayBefore = new Date(at.getTime() - connection.minAbsenceSeconds * 1000)
  const atDay = sql`(${day}::date)`
  // `previous` is read from the statement's snapshot. When two requests of one player run at once,
  // the update re-checks its condition against the row the other wrote.
  await db.execute(sql`
    with previous as (
      select ${players.id} as id, ${players.lastSeenAt} as last_seen_at
      from ${players}
      where ${players.id} = ${connection.playerId}
    ),
    touched as (
      update ${players}
      set last_seen_at = greatest(${players.lastSeenAt}, ${at}),
        away_since = case
          when previous.last_seen_at < ${awayBefore}
            then coalesce(${players.awaySince}, previous.last_seen_at)
          else ${players.awaySince}
        end
      from previous
      where ${players.id} = previous.id
        and (
          ${players.lastSeenAt} is null
          or ${players.lastSeenAt} < ${throttledBefore}
          or (${players.lastSeenAt} at time zone 'UTC')::date < ${atDay}
        )
      returning ${players.id} as id, previous.last_seen_at as previous_seen_at
    )
    insert into ${playerConnectionDays} (player_id, day)
    select id, ${atDay} from touched
    where previous_seen_at is null or (previous_seen_at at time zone 'UTC')::date < ${atDay}
    on conflict do nothing
  `)
}

/** Whether bots count is `population.count_in_contract_budgets` of `gameconfig/bots.json`. */
export class DrizzlePlayerActivity implements PlayerActivity<Tx> {
  constructor(private readonly options: { readonly countBots: boolean }) {}

  async countRegisteredPlayerDays(
    tx: Tx,
    range: { readonly fromDay: number; readonly toDay: number },
  ): Promise<number> {
    const [row] = await tx
      .select({ count: count() })
      .from(playerConnectionDays)
      .innerJoin(players, eq(players.id, playerConnectionDays.playerId))
      .where(
        and(
          ne(players.authType, 'guest'),
          this.options.countBots
            ? undefined
            : notExists(
                tx
                  .select({ playerId: botPlayers.playerId })
                  .from(botPlayers)
                  .where(eq(botPlayers.playerId, players.id)),
              ),
          gte(playerConnectionDays.day, utcDay(new Date(range.fromDay))),
          lt(playerConnectionDays.day, utcDay(new Date(range.toDay))),
        ),
      )
    return row?.count ?? 0
  }
}

/** As a `date` literal. */
function utcDay(instant: Date): string {
  return instant.toISOString().slice(0, 10)
}
