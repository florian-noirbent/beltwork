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
import type { GameCatalog } from '@beltwork/game-config'
import { and, desc, eq, gt, gte, inArray, lt, lte, or, sql, type SQL } from 'drizzle-orm'
import type { ContractRepository } from '../application/ports/contract-repository.js'
import { nameJournalMetadata } from '../application/journal-metadata-names.js'
import { settleStationOfPlayer } from '../application/settle-station.js'
import type { Tx } from '../db/client.js'
import { playerJournalEntries, players } from '../db/schema.js'
import { DrizzleContractRepository } from '../infra/contract.repository.js'
import type { AppServices } from '../types/api.js'
import { settleStationDeps } from './station-settlement.js'

const PLAYER_JOURNAL_PAGE_SIZE = 20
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
      metadata: playerJournalEntries.metadataJson,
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
    events: visibleRows.map((row) => toJournalEvent(row, services.catalog)),
    next_cursor:
      hasMore && lastVisibleRow
        ? encodeJournalCursor({
            occurredAt: lastVisibleRow.occurredAt,
            id: lastVisibleRow.id,
          })
        : null,
  }
}

type JournalRow = {
  readonly id: string
  readonly eventType: string
  readonly importance: JournalImportance
  readonly description: string
  readonly metadata: unknown
  readonly occurredAt: Date
}

function toJournalEvent(row: JournalRow, catalog: GameCatalog): JournalEvent {
  return {
    id: row.id,
    event_type: row.eventType,
    importance: row.importance,
    description: row.description,
    metadata: nameJournalMetadata(row.metadata, catalog),
    occurred_at: row.occurredAt.toISOString(),
  }
}

function encodeJournalCursor(cursor: JournalEventsCursor): string {
  return Buffer.from(
    JSON.stringify({
      occurred_at: cursor.occurredAt.toISOString(),
      id: cursor.id,
    }),
    'utf8',
  ).toString('base64url')
}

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

const AWAY_EVENT_TYPES = {
  rigReturned: 'station.mining.rig.returned.v1',
  constructionCompleted: 'station.building.construction.completed.v1',
  upgradeCompleted: 'station.building.upgrade.finalize.v1',
  batchFinished: 'station.factory.batch.finished.v1',
  hubArrived: 'station.trade.trip.arrived.v1',
  hubReturned: 'station.trade.trip.returned.v1',
  helpReceived: 'station.help.received.v1',
  deliveryCommitted: 'station.contract.delivery.committed.v1',
  cyclerMet: 'station.contract.reward.received.v1',
} as const satisfies Record<string, JournalEventType>

/** After `since`, up to and including `until`. */
type AwayPeriod = {
  readonly since: Date
  readonly until: Date
}

type JournalPeriodSummary = Omit<AwaySummary, 'since' | 'until' | 'contracts'>

/**
 * `null` when no summary is waiting. A summary waits from a return after an absence
 * (`recordPlayerConnection`) until `markAwaySummarySeen`. The station is settled first, so the
 * journal holds the changes that no wake event has written yet.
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
      ...(await summariseJournalPeriod(tx, services.catalog, playerId, period)),
      contracts: await readClosedContractResults(tx, contractRepository, playerId, period),
    },
  }))
}

/** Clears only the summary of the given `since`, so a late request leaves a newer one waiting. */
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
 * Adds up the player's journal entries from their metadata. An entry that lacks a field (an older
 * row) adds nothing for it. The goods of a delivery come from the entry of its commit, matched by
 * `trip_id`, whenever the commit was.
 */
async function summariseJournalPeriod(
  tx: Tx,
  catalog: GameCatalog,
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
      and ${entries.eventType} in (${AWAY_EVENT_TYPES.rigReturned}, ${AWAY_EVENT_TYPES.hubReturned}, ${AWAY_EVENT_TYPES.helpReceived})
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
      metadata: entries.metadataJson,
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
    help_received: resourcesOf(AWAY_EVENT_TYPES.helpReceived),
    warnings: {
      count: totals?.warnings ?? 0,
      latest: latestWarnings.map((row) => toJournalEvent(row, catalog)),
    },
  }
}

/**
 * Read from the contract rows, since the close of a contract writes nothing to a journal. A closed
 * week takes no delivery, so the rows are final and need no lock.
 */
async function readClosedContractResults<TTx>(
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
      reputation_bonus: contribution.reputationBonus,
    })
  }
  return results
}

/** An empty array when the value is not an array (a missing key, or an older row). */
function jsonArray(value: SQL): SQL {
  return sql`case when jsonb_typeof(${value}) = 'array' then ${value} else '[]'::jsonb end`
}
