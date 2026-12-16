import type {
  AuthenticatedSessionResponse,
  AwaySummaryResponse,
  AwaySummarySeenResponse,
  StationSnapshotResponse,
} from '@beltwork/contracts'
import { eq } from 'drizzle-orm'
import { toQuantity, type DeliveryTrip, type StationJournalEntry } from '@beltwork/domain'
import { describe, expect, it } from 'vitest'
import { deliveryTripCommittedJournalRecord } from '../application/contract/delivery-journal.js'
import type { StationJournalRecord } from '../application/ports/station-journal.js'
import { toStationJournalRecord } from '../application/station-journal-records.js'
import { db } from '../db/client.js'
import { contractContributions, playerJournalEntries, players, stations } from '../db/schema.js'
import {
  FIRST_TEMPLATE,
  insertContractRow,
  insertIssuingHubs,
  insertWeekRow,
  weekAt,
} from '../test/contractFixtures.js'
import { getSessionCookiePair } from '../test/sessionCookie.js'
import {
  placeBuilding,
  setStationInventory,
  TEST_STORAGE_SLOT,
  TEST_UPGRADE_FUNDS,
  testConstruction,
} from '../test/stationFixtures.js'
import { createTestClock } from '../test/testClock.js'
import { testGameCatalog } from '../test/testGameConfig.js'
import { clearTestDatabase } from '../test/testDatabase.js'
import { buildTestServer, buildTestServerWithServices } from '../test/testServer.js'

const runDbTests = process.env.RUN_DB_TESTS === '1'

/** The last connection before the absence: a Sunday, so the contract week closes during it. */
const LEFT_AT = new Date('2026-12-20T22:00:00.000Z')
/** The return, ten hours later, after the week that opened on 2026-12-14 closed at 00:00 UTC. */
const BACK_AT = new Date('2026-12-21T08:00:00.000Z')
const HOUR_MS = 3_600_000
const at = (hours: number) => new Date(LEFT_AT.getTime() + hours * HOUR_MS)

async function startPlayer() {
  const clock = createTestClock(LEFT_AT)
  const { app } = buildTestServerWithServices({ clock })
  const startNow = await app.inject({ method: 'POST', url: '/v1/session/start-now' })
  const cookie = getSessionCookiePair(startNow.headers['set-cookie'])
  const playerId = startNow.json<AuthenticatedSessionResponse>().profile.id
  // The first authenticated request records the last connection before the absence.
  const station = await app.inject({ method: 'GET', url: '/v1/station', headers: { cookie } })
  const stationId = station.json<StationSnapshotResponse>().id
  return { app, clock, cookie, playerId, stationId }
}

type Pilot = Awaited<ReturnType<typeof startPlayer>>

async function readSummary(pilot: Pilot): Promise<AwaySummaryResponse> {
  const response = await pilot.app.inject({
    method: 'GET',
    url: '/v1/journal/away-summary',
    headers: { cookie: pilot.cookie },
  })
  expect(response.statusCode).toBe(200)
  return response.json<AwaySummaryResponse>()
}

async function markSeen(pilot: Pilot, since: string): Promise<AwaySummarySeenResponse> {
  const response = await pilot.app.inject({
    method: 'POST',
    url: '/v1/journal/away-summary/seen',
    headers: { cookie: pilot.cookie },
    payload: { since },
  })
  expect(response.statusCode).toBe(200)
  return response.json<AwaySummarySeenResponse>()
}

type JournalRow = {
  eventType: string
  importance: 'info' | 'important' | 'warning'
  occurredAt: Date
  metadata: Record<string, unknown>
  description?: string
}

async function insertJournal(playerId: string, stationId: string, rows: JournalRow[]) {
  await db.insert(playerJournalEntries).values(
    rows.map((row) => ({
      playerId,
      stationId,
      eventType: row.eventType,
      importance: row.importance,
      description: row.description ?? row.eventType,
      occurredAt: row.occurredAt,
      metadataJson: row.metadata,
    })),
  )
}

const resources = (entries: Record<string, number>) =>
  Object.entries(entries).map(([resource_key, amount]) => ({ resource_key, amount }))

/**
 * The fixed journal of the absence: every type the summary adds up, entries on both edges of the
 * period, a warning list longer than the limit, and a delivery committed before the absence that
 * meets the cycler during it.
 */
function fixedJournal(): JournalRow[] {
  return [
    // Before the absence: not counted, except the commit whose trip meets the cycler later.
    {
      eventType: 'station.mining.rig.returned.v1',
      importance: 'important',
      occurredAt: at(-1),
      metadata: { resources: resources({ iron_ore: 999 }) },
    },
    {
      eventType: 'station.contract.delivery.committed.v1',
      importance: 'info',
      occurredAt: at(-2),
      metadata: {
        trip_id: 'trip-cycler',
        reward_credits: 1_500,
        lines: [
          { contract_id: 'c', resource_key: 'station_parts', amount: 3, reward_credits: 1_200 },
          { contract_id: 'd', resource_key: 'rig_kits', amount: 1, reward_credits: 300 },
        ],
      },
    },
    // The last connection itself is not after `since`.
    {
      eventType: 'station.trade.trip.arrived.v1',
      importance: 'info',
      occurredAt: at(0),
      metadata: { trip_id: 'trip-early', hub_id: 'hub', released_credits: 777 },
    },
    // During the absence.
    {
      eventType: 'station.mining.rig.returned.v1',
      importance: 'important',
      occurredAt: at(1),
      metadata: { resources: resources({ iron_ore: 70, water_ice: 30 }) },
    },
    {
      eventType: 'station.mining.rig.returned.v1',
      importance: 'important',
      occurredAt: at(2),
      metadata: { resources: resources({ iron_ore: 50 }) },
    },
    {
      eventType: 'station.building.construction.completed.v1',
      importance: 'important',
      occurredAt: at(1),
      metadata: { building_type: 'radiators', level: 1 },
    },
    {
      eventType: 'station.building.upgrade.finalize.v1',
      importance: 'important',
      occurredAt: at(2),
      metadata: { building_type: 'storage', level: 2 },
    },
    {
      eventType: 'station.building.upgrade.finalize.v1',
      importance: 'important',
      occurredAt: at(3),
      metadata: { building_type: 'storage', level: 3 },
    },
    {
      eventType: 'station.factory.batch.finished.v1',
      importance: 'important',
      occurredAt: at(3),
      metadata: { blueprint_id: 'refine_metal_plates', cycles_completed: 4 },
    },
    {
      eventType: 'station.factory.batch.finished.v1',
      importance: 'important',
      occurredAt: at(4),
      metadata: { blueprint_id: 'refine_metal_plates', cycles_completed: 2 },
    },
    {
      eventType: 'station.trade.trip.arrived.v1',
      importance: 'info',
      occurredAt: at(4),
      metadata: { trip_id: 'trip-hub', hub_id: 'hub', released_credits: 420 },
    },
    {
      eventType: 'station.trade.trip.returned.v1',
      importance: 'important',
      occurredAt: at(5),
      metadata: { trip_id: 'trip-hub', hub_id: 'hub', resources: resources({ water_ice: 12 }) },
    },
    {
      eventType: 'station.contract.reward.received.v1',
      importance: 'info',
      occurredAt: at(6),
      metadata: { trip_id: 'trip-cycler', contract_week_id: 'w', reward_credits: 1_500 },
    },
    {
      eventType: 'station.contract.delivery.returned.v1',
      importance: 'important',
      occurredAt: at(7),
      metadata: { trip_id: 'trip-cycler', contract_week_id: 'w' },
    },
    ...Array.from({ length: 6 }, (_, index): JournalRow => ({
      eventType: 'station.constraint.supply.v1',
      importance: 'warning',
      occurredAt: at(1 + index),
      metadata: {},
      description: `Warning ${index}`,
    })),
    // The instant of the return is still inside the period.
    {
      eventType: 'station.mining.rig.returned.v1',
      importance: 'important',
      occurredAt: BACK_AT,
      metadata: { resources: resources({ water_ice: 1 }) },
    },
    // After the return: not counted.
    {
      eventType: 'station.mining.rig.returned.v1',
      importance: 'important',
      occurredAt: at(11),
      metadata: { resources: resources({ iron_ore: 555 }) },
    },
  ]
}

describe('away summary routes', () => {
  it('require authentication', async () => {
    const app = buildTestServer({ checkReadiness: async () => {} })

    const read = await app.inject({ method: 'GET', url: '/v1/journal/away-summary' })
    const seen = await app.inject({
      method: 'POST',
      url: '/v1/journal/away-summary/seen',
      payload: { since: LEFT_AT.toISOString() },
    })

    expect(read.statusCode).toBe(401)
    expect(seen.statusCode).toBe(401)
  })
})

describe.runIf(runDbTests)('the "While you were away" summary (P8-02)', () => {
  it('waits for no new player and no player who keeps playing', async () => {
    await clearTestDatabase()
    const pilot = await startPlayer()

    expect(await readSummary(pilot)).toEqual({ summary: null })
    for (let minute = 0; minute < 60; minute += 5) {
      pilot.clock.advance(5 * 60_000)
      expect(await readSummary(pilot)).toEqual({ summary: null })
    }
  })

  it('adds up a fixed journal and the closed contracts, and is shown once per return', async () => {
    await clearTestDatabase()
    const pilot = await startPlayer()
    await insertJournal(pilot.playerId, pilot.stationId, fixedJournal())

    // Another player's entries never count.
    const [other] = await db
      .insert(players)
      .values({ displayName: 'Other', authType: 'guest' })
      .returning({ id: players.id })
    const [otherStation] = await db
      .insert(stations)
      .values({ playerId: other.id, x: 1, y: 1 })
      .returning({ id: stations.id })
    await insertJournal(other.id, otherStation.id, fixedJournal())

    // The week of 2026-12-14 closes during the absence; the one after it has not closed yet.
    await insertIssuingHubs()
    const closedWeek = weekAt('2026-12-16T00:00:00.000Z')
    const closedWeekId = await insertWeekRow(closedWeek)
    const openWeekId = await insertWeekRow(weekAt('2026-12-23T00:00:00.000Z'))
    const closedContract = await insertContractRow({
      contractWeekId: closedWeekId,
      rewardPerUnit: 400,
      demandUnits: 20,
      committedUnits: 14,
    })
    const openContract = await insertContractRow({
      contractWeekId: openWeekId,
      rewardPerUnit: 400,
      demandUnits: 20,
      committedUnits: 4,
    })
    const reachedAt = new Date(closedWeek.opensAt)
    await db.insert(contractContributions).values([
      { contractId: closedContract, playerId: other.id, units: 10, reachedAt },
      { contractId: closedContract, playerId: pilot.playerId, units: 4, reachedAt },
      { contractId: openContract, playerId: pilot.playerId, units: 4, reachedAt },
    ])

    pilot.clock.set(BACK_AT)
    const { summary } = await readSummary(pilot)

    expect(summary).toEqual({
      since: LEFT_AT.toISOString(),
      until: BACK_AT.toISOString(),
      entry_count: 18,
      resources_mined: resources({ iron_ore: 120, water_ice: 31 }),
      buildings_completed: [
        { building_type: 'radiators', level: 1 },
        { building_type: 'storage', level: 3 },
      ],
      factory_batches: [{ blueprint_id: 'refine_metal_plates', batches: 2, cycles: 6 }],
      hub_trips: {
        arrivals: 1,
        proceeds_credits: 420,
        goods_received: resources({ water_ice: 12 }),
      },
      deliveries: {
        meetings: 1,
        reward_credits: 1_500,
        goods_delivered: resources({ rig_kits: 1, station_parts: 3 }),
      },
      warnings: {
        count: 6,
        latest: [5, 4, 3, 2, 1].map((index) => ({
          id: expect.any(String) as unknown,
          event_type: 'station.constraint.supply.v1',
          importance: 'warning',
          description: `Warning ${index}`,
          occurred_at: at(1 + index).toISOString(),
        })),
      },
      contracts: [
        {
          contract_id: closedContract,
          hub_id: FIRST_TEMPLATE.hubId,
          resource_id: FIRST_TEMPLATE.resourceId,
          closed_at: new Date(closedWeek.closesAt).toISOString(),
          demand_units: 20,
          committed_units: 14,
          filled: false,
          reward_per_unit_credits: 400,
          own_units: 4,
          own_reward_credits: 1_600,
          rank: 2,
          total_contributors: 2,
        },
      ],
    })

    // Reading again changes nothing, until the client marks the summary seen.
    expect((await readSummary(pilot)).summary).toEqual(summary)
    expect(await markSeen(pilot, LEFT_AT.toISOString())).toEqual({ cleared: true })
    expect(await readSummary(pilot)).toEqual({ summary: null })
    expect(await markSeen(pilot, LEFT_AT.toISOString())).toEqual({ cleared: false })

    // The next absence has a summary of its own, from the last connection before it.
    pilot.clock.advance(2 * HOUR_MS)
    const next = await readSummary(pilot)
    expect(next.summary).toMatchObject({
      since: BACK_AT.toISOString(),
      entry_count: 1,
      resources_mined: resources({ iron_ore: 555 }),
      contracts: [],
    })
  })

  it('reads the metadata that the journal writers store', async () => {
    await clearTestDatabase()
    const pilot = await startPlayer()
    // The rows come from the builders the settle sequence and the delivery commit use, so a
    // metadata key that one of them renames fails here instead of leaving a silent zero.
    const trip: DeliveryTrip = {
      id: 'trip-cycler',
      destination: 'cycler',
      contractWeekId: 'week-1',
      meetingPoint: { x: 10, y: 20 },
      launchedAt: at(-2).getTime(),
      arriveAt: at(2).getTime(),
      returnAt: at(6).getTime(),
      phase: 'outbound',
      lines: [
        {
          side: 'deliver',
          contractId: 'contract-1',
          resourceId: 'station_parts',
          quantity: 3,
          totalCredits: 1_200,
          commissionCredits: 0,
        },
      ],
    }
    const occurredAt = at(2).getTime()
    const entries: StationJournalEntry[] = [
      {
        kind: 'mining_rig_returned',
        occurredAt,
        operationId: 'op-1',
        asteroidId: 'asteroid-1',
        returnReason: 'cargo_full',
        cargo: new Map([['iron_ore', toQuantity(70)]]),
      },
      {
        kind: 'building_construction_completed',
        occurredAt,
        buildingId: 'b-1',
        buildingType: 'radiators',
      },
      {
        kind: 'building_upgrade_completed',
        occurredAt,
        buildingId: 'b-2',
        buildingType: 'storage',
        level: 3,
      },
      {
        kind: 'factory_batch_finished',
        occurredAt,
        buildingId: 'b-3',
        buildingType: 'refinery',
        blueprintId: 'refine_metal_plates',
        cyclesCompleted: 4,
      },
      { kind: 'trade_trip_arrived', occurredAt, tripId: 't-1', hubId: 'hub', releasedCredits: 420 },
      {
        kind: 'trade_trip_returned',
        occurredAt,
        tripId: 't-1',
        hubId: 'hub',
        cargo: new Map([['water_ice', 12]]),
      },
      {
        kind: 'delivery_trip_arrived',
        occurredAt,
        tripId: trip.id,
        contractWeekId: trip.contractWeekId,
        rewardCredits: 1_200,
      },
    ]
    const records: StationJournalRecord[] = [
      deliveryTripCommittedJournalRecord(trip, testGameCatalog),
      ...entries.map((entry) => toStationJournalRecord(entry, testGameCatalog)),
    ]
    await insertJournal(
      pilot.playerId,
      pilot.stationId,
      records.map((record) => ({
        eventType: record.eventType,
        importance: record.importance,
        occurredAt: new Date(record.occurredAt),
        metadata: { ...record.metadata },
        description: record.description,
      })),
    )

    pilot.clock.set(BACK_AT)
    const { summary } = await readSummary(pilot)

    expect(summary).toMatchObject({
      entry_count: 7,
      resources_mined: resources({ iron_ore: 70 }),
      buildings_completed: [
        { building_type: 'radiators', level: 1 },
        { building_type: 'storage', level: 3 },
      ],
      factory_batches: [{ blueprint_id: 'refine_metal_plates', batches: 1, cycles: 4 }],
      hub_trips: {
        arrivals: 1,
        proceeds_credits: 420,
        goods_received: resources({ water_ice: 12 }),
      },
      deliveries: {
        meetings: 1,
        reward_credits: 1_200,
        goods_delivered: resources({ station_parts: 3 }),
      },
    })
  })

  it('leaves the summary waiting when the seen mark names another absence, and refuses a bad body', async () => {
    await clearTestDatabase()
    const pilot = await startPlayer()
    pilot.clock.set(BACK_AT)
    expect((await readSummary(pilot)).summary?.since).toBe(LEFT_AT.toISOString())

    expect(await markSeen(pilot, at(-5).toISOString())).toEqual({ cleared: false })
    const [row] = await db
      .select({ awaySince: players.awaySince })
      .from(players)
      .where(eq(players.id, pilot.playerId))
    expect(row?.awaySince).toEqual(LEFT_AT)

    const invalid = await pilot.app.inject({
      method: 'POST',
      url: '/v1/journal/away-summary/seen',
      headers: { cookie: pilot.cookie },
      payload: { since: 'yesterday' },
    })
    expect(invalid.statusCode).toBe(400)
    expect(invalid.json()).toMatchObject({ error: 'invalid_payload' })
  })

  it('settles the station first, so a change that came due during the absence is counted', async () => {
    await clearTestDatabase()
    const pilot = await startPlayer()
    await setStationInventory(pilot.stationId, TEST_UPGRADE_FUNDS)
    const storageId = await placeBuilding(pilot.app, pilot.cookie, 'storage', TEST_STORAGE_SLOT)
    const upgrade = await pilot.app.inject({
      method: 'PATCH',
      url: `/v1/station/buildings/${storageId}`,
      headers: { cookie: pilot.cookie },
      payload: { action: 'upgrade' },
    })
    expect(upgrade.statusCode).toBe(200)

    // No worker runs here: only the settle of the summary's read finishes the upgrade.
    pilot.clock.advance(testConstruction('storage', 2).durationMs + 2 * HOUR_MS)
    const { summary } = await readSummary(pilot)

    expect(summary?.buildings_completed).toEqual([{ building_type: 'storage', level: 2 }])
  })
})
