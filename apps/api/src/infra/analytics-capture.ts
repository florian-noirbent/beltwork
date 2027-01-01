import { sql, type SQL } from 'drizzle-orm'
import type { JournalEntryMatch } from '../application/ports/objective-journal.js'
import { AdvisoryLockKey, advisoryTransactionLock } from '../db/advisory-locks.js'
import type { Tx } from '../db/client.js'
import {
  analyticsDeletedPurchases,
  analyticsMilestones,
  analyticsPlayerDays,
  analyticsPlayerMilestones,
  analyticsPlayers,
  analyticsSessions,
  analyticsTrades,
  playerJournalEntries,
  players,
  purchases,
  stationBuildings,
  stationNetWorth,
  stations,
  tradeTripLines,
  tradeTrips,
  vipSubscriptions,
} from '../db/schema.js'
import { journalMatchCondition } from './objective-journal.js'

const DAY_MS = 24 * 60 * 60 * 1000

/**
 * A milestone may date from an absence, so it is looked for as long as a guest without a session is
 * kept, and some days more.
 */
const MILESTONE_ACTIVITY_MS = 40 * DAY_MS

/**
 * The journal is read again from this long before the last read: an entry may be dated from before
 * the moment it was written, when the worker catches up.
 */
const JOURNAL_OVERLAP_MS = 7 * DAY_MS

/** The trips are read again from this long before the newest one kept, in case an earlier run failed. */
const TRADE_OVERLAP_MS = 7 * DAY_MS

export const FIRST_DELIVERY_MILESTONE = 'first_contract_delivery'

/** In the order a player meets them. */
export type AnalyticsMilestone = {
  readonly id: string
  readonly title: string
  readonly match: JournalEntryMatch
}

type CaptureScope = {
  readonly at: Date
  readonly milestones: readonly AnalyticsMilestone[]
  /** Only this player, before they are deleted. */
  readonly playerId?: string
}

/**
 * Copies what the analytics keep of the game: payments, trades, milestones and the progress of the
 * day. The game deletes most of it with the player, and guests who leave are deleted, so statistics
 * read from the game's own tables would only know the players who stayed. Running it again changes
 * nothing but the progress of the current day.
 */
export async function captureAnalytics(tx: Tx, scope: CaptureScope): Promise<void> {
  await tx.execute(advisoryTransactionLock(AdvisoryLockKey.analyticsCapture))
  await capturePlayers(tx, scope)
  await captureTrades(tx, scope)
  await captureMilestones(tx, scope)
  await captureProgress(tx, scope)
  // Last: until the commit, it keeps the players' own requests from recording their activity.
  await tx.execute(sql`
    update ${analyticsPlayers} ap set milestones_read_at = ${scope.at}
    where ${inScope(scope)} and ${wasActive(scope)}
  `)
}

/**
 * Cuts the link to a player who is being deleted. Their purchases are copied without the id, and the
 * payments keep only their day, because the exact time would lead to the payment and so to the person.
 */
export async function detachAnalyticsPlayer(tx: Tx, playerId: string, at: Date): Promise<void> {
  await tx.execute(sql`
    insert into ${analyticsDeletedPurchases} (
      analytics_player_id, product_id, store, status, amount_cents, currency, paid_on
    )
    select ap.id, pu.product_id, pu.store, pu.status, pu.amount_cents, pu.currency,
      (pu.paid_at at time zone 'UTC')::date
    from ${purchases} pu
    join ${analyticsPlayers} ap on ap.player_id = pu.player_id
    where pu.player_id = ${playerId} and pu.status in ('paid', 'refunded')
      and pu.paid_at is not null and not pu.is_test
  `)
  await tx.execute(sql`
    update ${analyticsPlayers}
    set player_id = null, deleted_at = ${at},
      first_paid_at = date_trunc('day', first_paid_at, 'UTC'),
      first_subscribed_at = date_trunc('day', first_subscribed_at, 'UTC')
    where player_id = ${playerId}
  `)
}

/** The analytics rows `ap` of the scope. */
function inScope({ playerId }: CaptureScope): SQL {
  return playerId === undefined ? sql`ap.player_id is not null` : sql`ap.player_id = ${playerId}`
}

/** Whether a player `ap` may have reached a milestone since the last run. */
function wasActive({ at }: CaptureScope): SQL {
  const activeSince = new Date(at.getTime() - MILESTONE_ACTIVITY_MS)
  return sql`(ap.last_activity_at is null or ap.last_activity_at >= ${activeSince})`
}

async function capturePlayers(tx: Tx, scope: CaptureScope): Promise<void> {
  const { at, playerId } = scope
  // A player who never sent a request after their creation.
  await tx.execute(sql`
    insert into ${analyticsPlayers} (player_id, created_at, registered_at)
    select p.id, p.created_at, case when p.auth_type <> 'guest' then ${at}::timestamptz end
    from ${players} p
    where ${playerId === undefined ? sql`true` : sql`p.id = ${playerId}`}
    on conflict (player_id) do nothing
  `)
  if (playerId === undefined) {
    // A player deleted while their capture failed.
    await tx.execute(sql`
      update ${analyticsPlayers} ap set player_id = null, deleted_at = ${at}
      where ap.player_id is not null
        and not exists (select 1 from ${players} p where p.id = ap.player_id)
    `)
  }
  await tx.execute(sql`
    update ${analyticsPlayers} ap
    set first_paid_at = paid.first_paid_at, first_subscribed_at = paid.first_subscribed_at
    from (
      select pu.player_id,
        min(pu.paid_at) filter (where pu.status = 'paid') as first_paid_at,
        min(vip.created_at) as first_subscribed_at
      from ${purchases} pu
      left join ${vipSubscriptions} vip on vip.purchase_id = pu.id
      where not pu.is_test and pu.player_id is not null
      group by pu.player_id
    ) paid
    where paid.player_id = ap.player_id and ${inScope(scope)}
      and (ap.first_paid_at, ap.first_subscribed_at)
        is distinct from (paid.first_paid_at, paid.first_subscribed_at)
  `)
}

async function captureTrades(tx: Tx, scope: CaptureScope): Promise<void> {
  await tx.execute(sql`
    insert into ${analyticsTrades} (
      trip_id, resource_id, analytics_player_id, hub_id, side, quantity, total_credits, traded_at
    )
    select trip.id, line.resource_id, ap.id, trip.hub_id, line.side, line.quantity,
      line.total_credits, trip.launched_at
    from ${tradeTrips} trip
    join ${tradeTripLines} line on line.trip_id = trip.id
    join ${stations} station on station.id = trip.station_id
    join ${analyticsPlayers} ap on ap.player_id = station.player_id
    where ${inScope(scope)}
      and trip.help_request_id is null
      and trip.launched_at >= coalesce(
        (select max(traded_at) from ${analyticsTrades}) - ${`${TRADE_OVERLAP_MS} milliseconds`}::interval,
        '-infinity'
      )
    on conflict (trip_id, resource_id) do nothing
  `)
}

async function captureMilestones(tx: Tx, scope: CaptureScope): Promise<void> {
  const { milestones, playerId } = scope
  if (playerId === undefined) {
    await replaceMilestoneList(tx, milestones)
  }

  // Estimates of the many subqueries would turn JIT on, which takes longer than the reads.
  await tx.execute(sql`set local jit = off`)
  const entry = {
    eventType: sql.raw('entry.event_type'),
    metadata: sql.raw('entry.metadata_json'),
  }
  for (const { id, match } of milestones) {
    await tx.execute(sql`
      insert into ${analyticsPlayerMilestones} (analytics_player_id, milestone, reached_at)
      select ap.id, ${id}, first.reached_at
      from ${analyticsPlayers} ap
      cross join lateral (
        select min(entry.occurred_at) as reached_at from ${playerJournalEntries} entry
        where entry.player_id = ap.player_id and ${journalMatchCondition(entry, match)}
          and entry.occurred_at >= coalesce(
            ap.milestones_read_at - ${`${JOURNAL_OVERLAP_MS} milliseconds`}::interval, '-infinity'
          )
      ) first
      where ${inScope(scope)} and ${wasActive(scope)}
        and first.reached_at is not null
        and not exists (
          select 1 from ${analyticsPlayerMilestones} done
          where done.analytics_player_id = ap.id and done.milestone = ${id}
        )
      on conflict do nothing
    `)
  }
  await tx.execute(sql`
    insert into ${analyticsPlayerMilestones} (analytics_player_id, milestone, reached_at)
    select ap.id, ${FIRST_DELIVERY_MILESTONE}, min(trade.traded_at)
    from ${analyticsPlayers} ap
    join ${analyticsTrades} trade on trade.analytics_player_id = ap.id and trade.side = 'deliver'
    where ${inScope(scope)}
    group by ap.id
    on conflict do nothing
  `)
}

/** A milestone that is new in the list may have been reached long ago: the journal is read whole. */
async function replaceMilestoneList(
  tx: Tx,
  milestones: readonly AnalyticsMilestone[],
): Promise<void> {
  const previous = await tx
    .delete(analyticsMilestones)
    .returning({ milestone: analyticsMilestones.milestone })
  const known = new Set(previous.map(({ milestone }) => milestone))
  if (milestones.some(({ id }) => !known.has(id))) {
    await tx.execute(sql`
      update ${analyticsPlayers} set milestones_read_at = null where milestones_read_at is not null
    `)
  }
  await tx
    .insert(analyticsMilestones)
    .values(
      [...milestones, { id: FIRST_DELIVERY_MILESTONE, title: 'First contract delivery' }].map(
        ({ id, title }, index) => ({ milestone: id, step: index + 1, title }),
      ),
    )
}

/**
 * The progress of the players of the day. The first run of a day also fills in those of the day
 * before who came after its last run.
 */
async function captureProgress(tx: Tx, scope: CaptureScope): Promise<void> {
  const today = scope.at.toISOString().slice(0, 10)
  const yesterday = new Date(scope.at.getTime() - DAY_MS).toISOString().slice(0, 10)
  const insertProgress = (day: string, onConflict: SQL) => sql`
    insert into ${analyticsPlayerDays} (
      analytics_player_id, day, net_worth, credits, building_levels
    )
    select ap.id, ${day}::date, worth.net_worth, worth.credits, (
      select coalesce(sum(building.level), 0) from ${stationBuildings} building
      where building.station_id = worth.station_id
    )
    from ${analyticsPlayers} ap
    join ${stationNetWorth} worth on worth.player_id = ap.player_id
    where ${inScope(scope)} and exists (
      select 1 from ${analyticsSessions} session
      where session.analytics_player_id = ap.id
        and session.last_activity_at >= ${`${day}T00:00:00Z`}::timestamptz
        and session.started_at < ${`${day}T00:00:00Z`}::timestamptz + interval '1 day'
    )
    on conflict (analytics_player_id, day) ${onConflict}
  `
  await tx.execute(insertProgress(yesterday, sql`do nothing`))
  await tx.execute(
    insertProgress(
      today,
      sql`do update set net_worth = excluded.net_worth, credits = excluded.credits,
        building_levels = excluded.building_levels`,
    ),
  )
}
