import {
  AWAY_SUMMARY_WARNING_LIMIT,
  type AwayContractResult,
  type AwaySummary,
  type AwaySummaryResponse,
  type AwaySummarySeenResponse,
  type JournalDateRange,
  type JournalEvent,
  type JournalEventType,
  type JournalEventsResponse,
  type JournalImportance,
  type ResourceAmount,
} from '@beltwork/contracts'
import { and, desc, eq, gt, gte, inArray, lt, lte, or, sql, type SQL } from 'drizzle-orm'
import type { ContractRepository } from '../application/ports/contract-repository.js'
import { settleStationOfPlayer } from '../application/settle-station.js'
import type { Tx } from '../db/client.js'
import { playerJournalEntries, players } from '../db/schema.js'
import { DrizzleContractRepository } from '../infra/contract.repository.js'
import type { AppServices } from '../types/api.js'
import { settleStationDeps } from './station-settlement.js'

export const PLAYER_JOURNAL_PAGE_SIZE = 20
export type JournalEventsCursor = {
  occurredAt: Date
  id: string
}

type JournalEventsQuery = {
  dateRange?: JournalDateRange
  importance?: JournalImportance[]
  eventTypes?: JournalEventType[]
  cursor?: JournalEventsCursor | null
}

export async function getJournalEventsForPlayer(
  services: AppServices,
  playerId: string,
  query: JournalEventsQuery = {},
): Promise<JournalEventsResponse> {
  const effectiveDateRange = query.dateRange ?? 'all'
  const now = services.clock.now()
  const conditions = [eq(playerJournalEntries.playerId, playerId)]
  const rangeStart = resolveJournalDateRangeStart(effectiveDateRange, now)

  if (rangeStart) {
    conditions.push(gte(playerJournalEntries.occurredAt, rangeStart))
  }

  if (query.importance && query.importance.length > 0) {
    conditions.push(inArray(playerJournalEntries.importance, query.importance))
  }

  if (query.eventTypes && query.eventTypes.length > 0) {
    conditions.push(inArray(playerJournalEntries.eventType, query.eventTypes))
  }

  if (query.cursor) {
    conditions.push(
      or(
        lt(playerJournalEntries.occurredAt, query.cursor.occurredAt),
        and(
          eq(playerJournalEntries.occurredAt, query.cursor.occurredAt),
          lt(playerJournalEntries.id, query.cursor.id),
        ),
      )!,
    )
  }

  const journalRows = await services.db
    .select({
      id: playerJournalEntries.id,
      eventType: playerJournalEntries.eventType,
      importance: playerJournalEntries.importance,
      description: playerJournalEntries.description,
      occurredAt: playerJournalEntries.occurredAt,
    })
    .from(playerJournalEntries)
    .where(and(...conditions))
    .orderBy(desc(playerJournalEntries.occurredAt), desc(playerJournalEntries.id))
    .limit(PLAYER_JOURNAL_PAGE_SIZE + 1)

  const hasMore = journalRows.length > PLAYER_JOURNAL_PAGE_SIZE
  const visibleRows = journalRows.slice(0, PLAYER_JOURNAL_PAGE_SIZE)
  const lastVisibleRow = visibleRows.at(-1)

  return {
    events: visibleRows.map((row) => ({
      id: row.id,
      event_type: row.eventType,
      importance: row.importance,
      description: row.description,
      occurred_at: row.occurredAt.toISOString(),
    })),
    next_cursor:
      hasMore && lastVisibleRow
        ? encodeJournalCursor({
            occurredAt: lastVisibleRow.occurredAt,
            id: lastVisibleRow.id,
          })
        : null,
  }
}

export function encodeJournalCursor(cursor: JournalEventsCursor): string {
  return Buffer.from(
    JSON.stringify({
      occurred_at: cursor.occurredAt.toISOString(),
      id: cursor.id,
    }),
    'utf8',
  ).toString('base64url')
}

/**
 * Decodes a cursor made by `encodeJournalCursor`.
 *
 * @param rawCursor Cursor sent by the client.
 * @returns The cursor, or `null` when it is not one `encodeJournalCursor` could have made.
 */
export function decodeJournalCursor(rawCursor: string): JournalEventsCursor | null {
  let payload: unknown

  try {
    payload = JSON.parse(Buffer.from(rawCursor, 'base64url').toString('utf8'))
  } catch {
    return null
  }

  if (
    typeof payload !== 'object' ||
    payload === null ||
    typeof (payload as Record<string, unknown>).occurred_at !== 'string' ||
    typeof (payload as Record<string, unknown>).id !== 'string'
  ) {
    return null
  }

  const occurredAt = new Date((payload as Record<string, string>).occurred_at)
  if (Number.isNaN(occurredAt.getTime())) {
    return null
  }

  return {
    occurredAt,
    id: (payload as Record<string, string>).id,
  }
}

function resolveJournalDateRangeStart(dateRange: JournalDateRange, now: Date): Date | null {
  if (dateRange === 'all') {
    return null
  }

  const durationMs =
    dateRange === '24h'
      ? 24 * 60 * 60 * 1000
      : dateRange === '7d'
        ? 7 * 24 * 60 * 60 * 1000
        : 30 * 24 * 60 * 60 * 1000

  return new Date(now.getTime() - durationMs)
}

/**
 * The journal event types that the away summary adds up (roadmap item `P8-02`). Each is a type of
 * the journal event type registry, so a renamed type fails the typecheck here.
 */
const AWAY_EVENT_TYPES = {
  rigReturned: 'station.mining.rig.returned.v1',
  constructionCompleted: 'station.building.construction.completed.v1',
  upgradeCompleted: 'station.building.upgrade.finalize.v1',
  batchFinished: 'station.factory.batch.finished.v1',
  hubArrived: 'station.trade.trip.arrived.v1',
  hubReturned: 'station.trade.trip.returned.v1',
  deliveryCommitted: 'station.contract.delivery.committed.v1',
  cyclerMet: 'station.contract.reward.received.v1',
} as const satisfies Record<string, JournalEventType>

/** An absence: after `since`, the player's last connection before it, and up to `until`. */
export type AwayPeriod = {
  readonly since: Date
  readonly until: Date
}

/** What `summariseJournalPeriod` adds up: the journal part of an away summary. */
export type JournalPeriodSummary = Omit<AwaySummary, 'since' | 'until' | 'contracts'>

/**
 * `GET /v1/journal/away-summary`: the "While you were away" summary waiting for the player
 * (roadmap item `P8-02`), or `null` when none is waiting.
 *
 * A summary waits while `players.away_since` is set: the authentication step sets it when a
 * request comes more than `AWAY_SUMMARY_MIN_ABSENCE_SECONDS` after the player's last connection
 * (`recordPlayerConnection`), and `markAwaySummarySeen` clears it. Before it reads, the route
 * settles the player's station up to the clock's time, as `GET /v1/station` does, so the entries
 * of changes that came due during the absence and that no wake event has written yet are in the
 * journal. It then reads, in one transaction, the journal entries dated after `away_since` and at
 * or before that time (`summariseJournalPeriod`) and the contracts the player delivered to whose
 * week closed in the same period (`readClosedContractResults`). Reading changes nothing: the summary
 * waits until the client marks it seen.
 *
 * @param services App services.
 * @param playerId The player.
 * @returns The summary, or `{ summary: null }`.
 */
export async function getAwaySummaryForPlayer(
  services: AppServices,
  playerId: string,
): Promise<AwaySummaryResponse> {
  const [player] = await services.db
    .select({ awaySince: players.awaySince })
    .from(players)
    .where(eq(players.id, playerId))
  const since = player?.awaySince ?? null
  if (since === null) {
    return { summary: null }
  }

  const until = services.clock.now()
  await settleStationOfPlayer(
    settleStationDeps(services),
    { playerId, effectiveAt: until.getTime(), trigger: 'read' },
    () => Promise.resolve(),
  )

  const period = { since, until }
  const contractRepository = new DrizzleContractRepository()
  return services.db.transaction(async (tx) => ({
    summary: {
      since: since.toISOString(),
      until: until.toISOString(),
      ...(await summariseJournalPeriod(tx, playerId, period)),
      contracts: await readClosedContractResults(tx, contractRepository, playerId, period),
    },
  }))
}

/**
 * `POST /v1/journal/away-summary/seen`: clears the waiting summary, so it is shown once per
 * return. Only the summary of the given `since` is cleared: a request that arrives after the
 * player left and came back again leaves the newer one waiting. Sending it twice is harmless, so
 * the route needs no idempotency key.
 *
 * @param services App services.
 * @param playerId The player.
 * @param since The `since` of the summary the client showed.
 * @returns Whether a waiting summary was cleared.
 */
export async function markAwaySummarySeen(
  services: AppServices,
  playerId: string,
  since: Date,
): Promise<AwaySummarySeenResponse> {
  const cleared = await services.db
    .update(players)
    .set({ awaySince: null })
    .where(and(eq(players.id, playerId), eq(players.awaySince, since)))
    .returning({ id: players.id })
  return { cleared: cleared.length > 0 }
}

/**
 * Adds up a player's journal entries dated after `period.since` and at or before `period.until`,
 * from the metadata that the settle sequence and the trip commits store with each entry:
 *
 * - `resources_mined`: the `resources` of each mining rig that came home;
 * - `buildings_completed`: the highest level each building type reached, a construction being
 *   level 1;
 * - `factory_batches`: per blueprint, the batches that finished and their `cycles_completed`;
 * - `hub_trips`: the freighters that reached a hub and the `released_credits` of their sales, and
 *   the `resources` of the freighters that came home from one;
 * - `deliveries`: the freighters that met the cycler and their `reward_credits`, and the `lines` of
 *   the commits of those same trips (matched by `trip_id`, whenever the commit was), which hold the
 *   goods delivered;
 * - `warnings`: the number of `warning` entries and the newest `AWAY_SUMMARY_WARNING_LIMIT`.
 *
 * Production that is not a finished batch writes no entry (ADR-0006), so it is not counted. An
 * entry whose metadata lacks a field (an older row) adds nothing for it.
 *
 * @param tx Transaction of the caller.
 * @param playerId The player.
 * @param period The absence.
 * @returns The journal part of the summary, every list sorted by its key.
 */
export async function summariseJournalPeriod(
  tx: Tx,
  playerId: string,
  period: AwayPeriod,
): Promise<JournalPeriodSummary> {
  const entries = playerJournalEntries
  const inPeriod = and(
    eq(entries.playerId, playerId),
    gt(entries.occurredAt, period.since),
    lte(entries.occurredAt, period.until),
  )
  const ofType = (eventType: JournalEventType) => sql`${entries.eventType} = ${eventType}`
  const countWhere = (condition: SQL) =>
    sql<number>`count(*) filter (where ${condition})`.mapWith(Number)
  const sumWhere = (condition: SQL, key: string) =>
    sql<number>`coalesce(sum((${entries.metadataJson} ->> ${key})::bigint) filter (where ${condition}), 0)`.mapWith(
      Number,
    )

  const [totals] = await tx
    .select({
      entries: sql<number>`count(*)`.mapWith(Number),
      warnings: countWhere(sql`${entries.importance} = 'warning'`),
      hubArrivals: countWhere(ofType(AWAY_EVENT_TYPES.hubArrived)),
      proceeds: sumWhere(ofType(AWAY_EVENT_TYPES.hubArrived), 'released_credits'),
      cyclerMeetings: countWhere(ofType(AWAY_EVENT_TYPES.cyclerMet)),
      rewards: sumWhere(ofType(AWAY_EVENT_TYPES.cyclerMet), 'reward_credits'),
    })
    .from(entries)
    .where(inPeriod)

  const resourceRows = await tx.execute<{
    event_type: string
    resource_key: string
    amount: string
  }>(sql`
    select ${entries.eventType} as event_type, item ->> 'resource_key' as resource_key,
      sum((item ->> 'amount')::bigint) as amount
    from ${entries}
    cross join lateral jsonb_array_elements(${jsonArray(sql`${entries.metadataJson} -> 'resources'`)}) as item
    where ${inPeriod}
      and ${entries.eventType} in (${AWAY_EVENT_TYPES.rigReturned}, ${AWAY_EVENT_TYPES.hubReturned})
    group by 1, 2
    order by 2
  `)
  const resourcesOf = (eventType: JournalEventType): ResourceAmount[] =>
    resourceRows.rows
      .filter((row) => row.event_type === eventType)
      .map((row) => ({ resource_key: row.resource_key, amount: Number(row.amount) }))

  const buildingType = sql<string>`${entries.metadataJson} ->> 'building_type'`
  const buildings = await tx
    .select({
      building_type: buildingType,
      level: sql<number>`max((${entries.metadataJson} ->> 'level')::int)`.mapWith(Number),
    })
    .from(entries)
    .where(
      and(
        inPeriod,
        inArray(entries.eventType, [
          AWAY_EVENT_TYPES.constructionCompleted,
          AWAY_EVENT_TYPES.upgradeCompleted,
        ]),
        sql`${entries.metadataJson} ? 'building_type'`,
        sql`${entries.metadataJson} ? 'level'`,
      ),
    )
    .groupBy(buildingType)
    .orderBy(buildingType)

  const blueprintId = sql<string>`${entries.metadataJson} ->> 'blueprint_id'`
  const batches = await tx
    .select({
      blueprint_id: blueprintId,
      batches: sql<number>`count(*)`.mapWith(Number),
      cycles:
        sql<number>`coalesce(sum((${entries.metadataJson} ->> 'cycles_completed')::bigint), 0)`.mapWith(
          Number,
        ),
    })
    .from(entries)
    .where(
      and(
        inPeriod,
        eq(entries.eventType, AWAY_EVENT_TYPES.batchFinished),
        sql`${entries.metadataJson} ? 'blueprint_id'`,
      ),
    )
    .groupBy(blueprintId)
    .orderBy(blueprintId)

  const deliveredRows = await tx.execute<{ resource_key: string; amount: string }>(sql`
    select line ->> 'resource_key' as resource_key, sum((line ->> 'amount')::bigint) as amount
    from ${entries}
    join ${entries} as sent
      on sent.player_id = ${entries.playerId}
      and sent.event_type = ${AWAY_EVENT_TYPES.deliveryCommitted}
      and sent.metadata_json ->> 'trip_id' = ${entries.metadataJson} ->> 'trip_id'
    cross join lateral jsonb_array_elements(${jsonArray(sql`sent.metadata_json -> 'lines'`)}) as line
    where ${inPeriod} and ${entries.eventType} = ${AWAY_EVENT_TYPES.cyclerMet}
    group by 1
    order by 1
  `)

  const latestWarnings = await tx
    .select({
      id: entries.id,
      eventType: entries.eventType,
      importance: entries.importance,
      description: entries.description,
      occurredAt: entries.occurredAt,
    })
    .from(entries)
    .where(and(inPeriod, eq(entries.importance, 'warning')))
    .orderBy(desc(entries.occurredAt), desc(entries.id))
    .limit(AWAY_SUMMARY_WARNING_LIMIT)

  return {
    entry_count: totals?.entries ?? 0,
    resources_mined: resourcesOf(AWAY_EVENT_TYPES.rigReturned),
    buildings_completed: buildings,
    factory_batches: batches,
    hub_trips: {
      arrivals: totals?.hubArrivals ?? 0,
      proceeds_credits: totals?.proceeds ?? 0,
      goods_received: resourcesOf(AWAY_EVENT_TYPES.hubReturned),
    },
    deliveries: {
      meetings: totals?.cyclerMeetings ?? 0,
      reward_credits: totals?.rewards ?? 0,
      goods_delivered: deliveredRows.rows.map((row) => ({
        resource_key: row.resource_key,
        amount: Number(row.amount),
      })),
    },
    warnings: {
      count: totals?.warnings ?? 0,
      latest: latestWarnings.map((row): JournalEvent => ({
        id: row.id,
        event_type: row.eventType,
        importance: row.importance,
        description: row.description,
        occurred_at: row.occurredAt.toISOString(),
      })),
    },
  }
}

/**
 * The final results of the contracts a player delivered to whose week closed after `period.since`
 * and at or before `period.until`, read from the contract rows: a contract's close writes nothing
 * to a station's journal, because that would be a write from outside the station. A closed week
 * takes no delivery, so the rows are final and are read without a lock.
 *
 * @param tx Transaction of the caller.
 * @param repository The contract reads.
 * @param playerId The player.
 * @param period The absence.
 * @returns One result per contract, in the order of the close, then of the hub and the resource.
 */
export async function readClosedContractResults<TTx>(
  tx: TTx,
  repository: ContractRepository<TTx>,
  playerId: string,
  period: AwayPeriod,
): Promise<AwayContractResult[]> {
  const delivered = await repository.listDeliveredContractsClosedIn(tx, playerId, {
    after: period.since.getTime(),
    until: period.until.getTime(),
  })
  const results: AwayContractResult[] = []
  for (const { contract, closesAt, totalContributors } of delivered) {
    const contribution = await repository.findContribution(tx, contract.id, playerId)
    if (contribution === null) {
      continue
    }
    results.push({
      contract_id: contract.id,
      hub_id: contract.hubId,
      resource_id: contract.resourceId,
      closed_at: new Date(closesAt).toISOString(),
      demand_units: contract.demandUnits,
      committed_units: contract.committedUnits,
      filled: contract.filledAt !== null,
      reward_per_unit_credits: contract.rewardPerUnit,
      own_units: contribution.units,
      own_reward_credits: contribution.units * contract.rewardPerUnit,
      rank: contribution.rank,
      total_contributors: totalContributors,
    })
  }
  return results
}

/**
 * A JSON value as an array for `jsonb_array_elements`: the value itself when it is an array, and an
 * empty array otherwise (a missing key, or an older row).
 *
 * @param value The JSON value.
 * @returns SQL of a `jsonb` array.
 */
function jsonArray(value: SQL): SQL {
  return sql`case when jsonb_typeof(${value}) = 'array' then ${value} else '[]'::jsonb end`
}
