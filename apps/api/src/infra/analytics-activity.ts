import { and, desc, eq, gte, sql, type SQL } from 'drizzle-orm'
import type { Database } from '../db/client.js'
import { keySharePlayer } from '../db/row-locks.js'
import {
  analyticsPlayers,
  analyticsSessions,
  players,
  purchases,
  stations,
  type analyticsPlatforms,
} from '../db/schema.js'

export type AnalyticsPlatform = (typeof analyticsPlatforms)[number]

/** A pause longer than this ends a play session, as in the usual analytics tools. */
export const PLAY_SESSION_GAP_MS = 30 * 60_000

/** Shorter than `PRESENCE_INTERVAL_MS` of the contracts, so that no presence is left out. */
export const ACTIVITY_THROTTLE_MS = 50_000

const LOCK_TIMEOUT_MS = 1_000

/** Whether an activity needs no write, on a last activity that was already read. */
export function isActivityRecorded(lastActivityAt: Date | null, at: Date): boolean {
  return lastActivityAt !== null && lastActivityAt.getTime() > at.getTime() - ACTIVITY_THROTTLE_MS
}

/**
 * The status of the row of `players` that is read, the highest that applies. A purchase that was
 * refunded, or made with a store's test money, pays nothing. The names are written out: in a select
 * list Drizzle leaves the table of a column out.
 */
function playerStatusSql(at: Date): SQL {
  return sql`case
    when exists (
      select 1 from ${stations} s where s.player_id = ${players}.id and s.vip_until > ${at}
    ) then 'subscribed'
    when exists (
      select 1 from ${purchases} p
      where p.player_id = ${players}.id and p.status = 'paid' and not p.is_test
    ) then 'paid_once'
    when ${players}.auth_type <> 'guest' then 'registered'
    else 'guest'
  end`
}

/**
 * Records that a player plays: the player's row at their first activity, and their play session,
 * which goes on after a pause of at most `PLAY_SESSION_GAP_MS` on the same platform. Of requests at
 * once, the lock of the player's row lets one through, and the throttle leaves the others out.
 */
export async function recordPlayerActivity(
  db: Database,
  { playerId, at, platform }: { playerId: string; at: Date; platform: AnalyticsPlatform },
): Promise<void> {
  await db.transaction(async (tx) => {
    // The player's request waits for this, so it gives up early on a row that the capture holds.
    await tx.execute(sql.raw(`set local lock_timeout = '${String(LOCK_TIMEOUT_MS)}ms'`))
    if (!(await keySharePlayer(tx, playerId))) {
      return
    }
    const [player] = await tx
      .select({
        createdAt: players.createdAt,
        authType: players.authType,
        status: playerStatusSql(at).mapWith(analyticsSessions.status),
      })
      .from(players)
      .where(eq(players.id, playerId))
    if (player === undefined) {
      return
    }

    const [recorded] = await tx
      .insert(analyticsPlayers)
      .values({
        playerId,
        createdAt: player.createdAt,
        firstPlatform: platform,
        lastActivityAt: at,
        registeredAt: player.authType === 'guest' ? null : at,
      })
      .onConflictDoUpdate({
        target: analyticsPlayers.playerId,
        set: {
          lastActivityAt: sql`excluded.last_activity_at`,
          firstPlatform: sql`coalesce(${analyticsPlayers.firstPlatform}, excluded.first_platform)`,
          registeredAt: sql`coalesce(${analyticsPlayers.registeredAt}, excluded.registered_at)`,
        },
        setWhere: sql`${analyticsPlayers.lastActivityAt} is null or ${analyticsPlayers.lastActivityAt} <= ${new Date(at.getTime() - ACTIVITY_THROTTLE_MS)}`,
      })
      .returning({ id: analyticsPlayers.id })
    if (recorded === undefined) {
      return
    }

    const [current] = await tx
      .select({ id: analyticsSessions.id })
      .from(analyticsSessions)
      .where(
        and(
          eq(analyticsSessions.analyticsPlayerId, recorded.id),
          eq(analyticsSessions.platform, platform),
          gte(analyticsSessions.lastActivityAt, new Date(at.getTime() - PLAY_SESSION_GAP_MS)),
        ),
      )
      .orderBy(desc(analyticsSessions.startedAt))
      .limit(1)
    if (current === undefined) {
      await tx.insert(analyticsSessions).values({
        analyticsPlayerId: recorded.id,
        platform,
        status: player.status,
        startedAt: at,
        lastActivityAt: at,
      })
    } else {
      await tx
        .update(analyticsSessions)
        .set({ lastActivityAt: at, status: player.status })
        .where(eq(analyticsSessions.id, current.id))
    }
  })
}
