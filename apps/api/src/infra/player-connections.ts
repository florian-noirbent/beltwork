import { and, count, eq, gte, lt, ne, notExists, sql } from 'drizzle-orm'
import type { PlayerActivity } from '../application/ports/player-activity.js'
import type { Database, Tx } from '../db/client.js'
import { botPlayers, playerConnectionDays, players } from '../db/schema.js'

/**
 * The record of player connections (ADR-0011, section 5, D32): `players.last_seen_at`, the last
 * connection date, and `player_connection_days`, one row per player and UTC day on which they
 * connected.
 */

/** What `recordPlayerConnection` writes, and when. */
export type PlayerConnection = {
  playerId: string
  /** The injected clock's time of the authenticated request. */
  at: Date
  /** `LAST_SEEN_THROTTLE_SECONDS`: the least time between two writes on one UTC day. */
  throttleSeconds: number
  /**
   * `AWAY_SUMMARY_MIN_ABSENCE_SECONDS`: the least gap after the stored `last_seen_at` for the
   * connection to be a return after an absence. Greater than `throttleSeconds`.
   */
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
 * Records a connection of a player, in one statement of its own that runs outside any transaction
 * of the request and holds no other lock (ADR-0011, section 10). The one caller that runs it in a
 * transaction is the return of a hidden station (`returnHiddenStation`), under the station lock:
 *
 * - `last_seen_at` becomes `greatest(last_seen_at, at)` when it is unset, older than the throttle,
 *   or in an earlier UTC day than `at`. So it never moves back, and it is written at most once per
 *   throttle on one day, but always on the first connection of a day.
 * - When the stored value was unset or lay in an earlier UTC day, the row of `at`'s UTC day is
 *   inserted into `player_connection_days`, with `ON CONFLICT DO NOTHING`.
 * - When the stored value lay more than `minAbsenceSeconds` before `at`, the connection is a return
 *   after an absence (roadmap item `P8-02`): `away_since` becomes the stored value, the start of
 *   the absence, unless a summary is already waiting, whose earlier `away_since` is kept so that
 *   one summary covers both absences. A first connection (no stored value) is no return.
 *
 * Guests are recorded like everyone else; the count leaves them out. An unknown player writes
 * nothing.
 *
 * @param db Database client, or the transaction that returns the player's hidden station.
 * @param connection The player, the time and the throttle.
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
  // the update re-checks its condition against the row the other wrote, and the insert of a day row
  // that the other inserted does nothing.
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

/**
 * `PlayerActivity` over Drizzle: one count over `player_connection_days` and `players`.
 *
 * Bot players are registered players (ADR-0015). Whether they count is
 * `population.count_in_contract_budgets` of `gameconfig/bots.json`.
 */
export class DrizzlePlayerActivity implements PlayerActivity<Tx> {
  /** @param options `countBots`: whether the days of bot players are counted. */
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

/**
 * The UTC day of an instant, as a `date` literal.
 *
 * @param instant The instant.
 * @returns For example `2026-12-14`.
 */
function utcDay(instant: Date): string {
  return instant.toISOString().slice(0, 10)
}
