import type { StationSnapshotResponse, WalletResponse } from '@beltwork/contracts'
import { isStationOverCapacity, type HubTradeTripLine } from '@beltwork/domain'
import type { FastifyInstance } from 'fastify'
import { describe, expect, it } from 'vitest'
import { pool } from '../db/client.js'
import { bootstrapTestHubs } from '../test/hubFixtures.js'
import { getSessionCookiePair } from '../test/sessionCookie.js'
import { createTestClock, TEST_CLOCK_START, type TestClock } from '../test/testClock.js'
import { clearTestDatabase } from '../test/testDatabase.js'
import { buildTestServerWithServices } from '../test/testServer.js'
import { insertCommittedTradeTrip } from '../test/tradeTripFixtures.js'
import type { AppServices } from '../types/api.js'
import { processDueDomainEventsOnce } from './domain-events.service.js'

/**
 * Acceptance tests of trade trips in the station settle (roadmap item P6-13, ADR-0009, section 5):
 * with trip rows inserted by the test, as the trip commit of P6-05 writes them, the proceeds
 * reach the wallet at `arrive_at` and the goods the inventory at `return_at`, on the first read or
 * by the wake event, each once, dated at its instant, and the ledger stays balanced.
 */

const runDbTests = process.env.RUN_DB_TESTS === '1'
const T0 = TEST_CLOCK_START.getTime()
const HUB_ID = 'ares_depot'
const LEG_MS = 15 * 60_000
const ARRIVE_AT = T0 + LEG_MS
const RETURN_AT = T0 + 2 * LEG_MS
const STARTING_CREDITS = 10_000
/** Water of the starting kit (`gameconfig/new-station.json`). */
const STARTING_WATER = 200

/** The lines of ADR-0009, section 10: they leave 22 909 credits in transit and buy 200 water. */
const LINES: readonly HubTradeTripLine[] = [
  {
    resourceId: 'metal_plates',
    side: 'sale',
    quantity: 100,
    totalCredits: 46_332,
    commissionCredits: 2_317,
  },
  {
    resourceId: 'water',
    side: 'purchase',
    quantity: 200,
    totalCredits: 21_106,
    commissionCredits: 0,
  },
]
const RELEASED = 22_909

type Player = {
  cookie: string
  playerId: string
  stationId: string
}

type World = {
  app: FastifyInstance
  services: AppServices
  clock: TestClock
}

/** A server whose agent does not run, with the hubs of the config, at `TEST_CLOCK_START`. */
async function startWorld(): Promise<World> {
  await clearTestDatabase()
  await bootstrapTestHubs()
  const clock = createTestClock()
  const { app, services } = buildTestServerWithServices({
    checkReadiness: () => Promise.resolve(),
    clock,
  })
  return { app, services, clock }
}

/** A guest with a station and a committed trip launched at `T0`. */
async function joinWithTrip(world: World): Promise<Player> {
  const startNow = await world.app.inject({ method: 'POST', url: '/v1/session/start-now' })
  const cookie = getSessionCookiePair(startNow.headers['set-cookie'])
  const station = (
    await world.app.inject({ method: 'GET', url: '/v1/station', headers: { cookie } })
  ).json<StationSnapshotResponse>()
  const owner = await pool.query<{ player_id: string }>(
    'select player_id from stations where id = $1',
    [station.id],
  )
  const playerId = owner.rows[0]?.player_id
  if (!playerId) {
    throw new Error('no owner for the new station')
  }
  await insertCommittedTradeTrip({
    stationId: station.id,
    playerId,
    hubId: HUB_ID,
    launchedAt: T0,
    legMs: LEG_MS,
    lines: LINES,
  })
  return { cookie, playerId, stationId: station.id }
}

async function wallet(world: World, player: Player): Promise<WalletResponse> {
  const response = await world.app.inject({
    method: 'GET',
    url: '/v1/wallet',
    headers: { cookie: player.cookie },
  })
  expect(response.statusCode).toBe(200)
  return response.json<WalletResponse>()
}

async function water(world: World, player: Player): Promise<number | undefined> {
  const response = await world.app.inject({
    method: 'GET',
    url: '/v1/station',
    headers: { cookie: player.cookie },
  })
  expect(response.statusCode).toBe(200)
  return response
    .json<StationSnapshotResponse>()
    .inventory.find((item) => item.resource_key === 'water')?.amount
}

/** The journal rows of trade trips. */
async function tripJournal(stationId: string) {
  const result = await pool.query<{ event_type: string; description: string; occurred_at: Date }>(
    `select event_type, description, occurred_at from player_journal_entries
     where station_id = $1 and event_type like 'station.trade.%' order by occurred_at, id`,
    [stationId],
  )
  return result.rows
}

/** The player's ledger entries, oldest first, without ids. */
async function playerEntries(playerId: string) {
  const result = await pool.query<{
    account: string
    kind: string
    amount: string
    effective_at: Date
  }>(
    `select a.kind as account, e.kind, e.amount::text, e.effective_at from ledger_entries e
     join accounts a on a.id = e.account_id
     where a.player_id = $1 order by e.effective_at, e.id`,
    [playerId],
  )
  return result.rows
}

/** The station's trade trips with their phase. */
async function tripPhases(stationId: string): Promise<string[]> {
  const result = await pool.query<{ phase: string }>(
    'select phase from trade_trips where station_id = $1',
    [stationId],
  )
  return result.rows.map((row) => row.phase)
}

/**
 * Checks that the ledger is balanced: the balances of all accounts sum to zero, and every
 * balance is the sum of its account's entries.
 */
async function expectLedgerBalanced(): Promise<void> {
  const result = await pool.query<{ total: string; mismatched: string }>(
    `select (select coalesce(sum(balance), 0) from accounts)::text as total,
            (select count(*) from accounts a
              where a.balance <> (select coalesce(sum(amount), 0) from ledger_entries e
                                  where e.account_id = a.id))::text as mismatched`,
  )
  expect(result.rows).toEqual([{ total: '0', mismatched: '0' }])
}

/** Runs the worker's processor until nothing is due at the clock time. */
async function runWorker(services: AppServices): Promise<void> {
  while ((await processDueDomainEventsOnce(services)) > 0) {
    // Each pass settles the due wake rows; a settle may move a wake row to a later due time.
  }
}

describe('trade trips in the settle', () => {
  it.runIf(runDbTests)(
    'moves the proceeds to the wallet on the first read after arrive_at, with a ledger entry and a journal entry dated then',
    async () => {
      const world = await startWorld()
      const ada = await joinWithTrip(world)

      world.clock.set(new Date(ARRIVE_AT - 1))
      expect(await wallet(world, ada)).toEqual({
        balance_credits: STARTING_CREDITS,
        in_transit_credits: RELEASED,
      })

      world.clock.set(new Date(ARRIVE_AT + 5 * 60_000))
      expect(await wallet(world, ada)).toEqual({
        balance_credits: STARTING_CREDITS + RELEASED,
        in_transit_credits: 0,
      })

      const releases = (await playerEntries(ada.playerId)).filter(
        (entry) => entry.kind === 'transit_release',
      )
      expect(releases).toEqual([
        {
          account: 'transit',
          kind: 'transit_release',
          amount: String(-RELEASED),
          effective_at: new Date(ARRIVE_AT),
        },
        {
          account: 'wallet',
          kind: 'transit_release',
          amount: String(RELEASED),
          effective_at: new Date(ARRIVE_AT),
        },
      ])
      expect(await tripJournal(ada.stationId)).toEqual([
        {
          event_type: 'station.trade.trip.arrived.v1',
          description: `Freighter reached Ares Freight Depot: ${RELEASED} credits moved to the wallet.`,
          occurred_at: new Date(ARRIVE_AT),
        },
      ])
      // The goods are still on the way back.
      expect(await water(world, ada)).toBe(STARTING_WATER)
      expect(await tripPhases(ada.stationId)).toEqual(['returning'])
      await expectLedgerBalanced()
    },
  )

  it.runIf(runDbTests)(
    'puts the goods in the inventory on the first read after return_at, above the storage capacity',
    async () => {
      const world = await startWorld()
      const ada = await joinWithTrip(world)
      // A new station has no storage: its starting kit already puts it over capacity.
      const loaded = await world.services.db.transaction((tx) =>
        world.services.stationRepository.load(tx, ada.stationId),
      )
      expect(loaded && isStationOverCapacity(loaded, world.services.stationRules)).toBe(true)

      world.clock.set(new Date(RETURN_AT - 1))
      expect(await water(world, ada)).toBe(STARTING_WATER)

      world.clock.set(new Date(RETURN_AT + 3_600_000))
      expect(await water(world, ada)).toBe(STARTING_WATER + 200)
      expect(await tripPhases(ada.stationId)).toEqual(['completed'])
      expect(await tripJournal(ada.stationId)).toEqual([
        expect.objectContaining({ occurred_at: new Date(ARRIVE_AT) }),
        {
          event_type: 'station.trade.trip.returned.v1',
          description: 'Freighter returned from Ares Freight Depot with Water x200.',
          occurred_at: new Date(RETURN_AT),
        },
      ])
      await expectLedgerBalanced()
    },
  )

  it.runIf(runDbTests)('applies neither step twice', async () => {
    const world = await startWorld()
    const ada = await joinWithTrip(world)
    world.clock.set(new Date(RETURN_AT + 1_000))
    await wallet(world, ada)
    const entries = await playerEntries(ada.playerId)
    const journal = await tripJournal(ada.stationId)

    for (const later of [RETURN_AT + 2_000, RETURN_AT + 3_600_000]) {
      world.clock.set(new Date(later))
      expect(await wallet(world, ada)).toEqual({
        balance_credits: STARTING_CREDITS + RELEASED,
        in_transit_credits: 0,
      })
      expect(await water(world, ada)).toBe(STARTING_WATER + 200)
    }
    await runWorker(world.services)

    expect(await playerEntries(ada.playerId)).toEqual(entries)
    expect(await tripJournal(ada.stationId)).toEqual(journal)
    await expectLedgerBalanced()
  })

  it.runIf(runDbTests)(
    'gives the same result with the worker stopped and with the worker running',
    async () => {
      const world = await startWorld()
      const offline = await joinWithTrip(world)
      const served = await joinWithTrip(world)
      // One settle sees the trip and schedules the wake at its arrival. The trip of the other
      // station waits for its first read.
      await wallet(world, served)
      const wake = await pool.query<{ due_at: Date }>(
        `select due_at from domain_events where station_id = $1 and event_type = 'station.wake.v1'`,
        [served.stationId],
      )
      expect(wake.rows).toEqual([{ due_at: new Date(ARRIVE_AT) }])

      // The worker reaches the arrival late, then the return.
      world.clock.set(new Date(ARRIVE_AT + 60_000))
      await runWorker(world.services)
      world.clock.set(new Date(RETURN_AT + 60_000))
      await runWorker(world.services)
      expect(await tripPhases(served.stationId)).toEqual(['completed'])
      expect(await tripPhases(offline.stationId)).toEqual(['outbound'])

      // The offline player reads once, long after both instants.
      world.clock.set(new Date(RETURN_AT + 6 * 3_600_000))
      const results = []
      for (const player of [offline, served]) {
        results.push({
          wallet: await wallet(world, player),
          water: await water(world, player),
          journal: await tripJournal(player.stationId),
          entries: await playerEntries(player.playerId),
          phases: await tripPhases(player.stationId),
        })
      }
      expect(results[0]).toEqual(results[1])
      expect(results[0]?.wallet).toEqual({
        balance_credits: STARTING_CREDITS + RELEASED,
        in_transit_credits: 0,
      })
      await expectLedgerBalanced()
    },
  )
})
