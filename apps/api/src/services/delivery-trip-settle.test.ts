import type { WalletResponse } from '@beltwork/contracts'
import { ledgerEntryTag, weekOf } from '@beltwork/domain'
import type { FastifyInstance, LightMyRequestResponse } from 'fastify'
import { describe, expect, it } from 'vitest'
import { pool } from '../db/client.js'
import { DrizzleLedger } from '../infra/ledger.js'
import { weekAfter } from '../test/contractFixtures.js'
import {
  exampleDeliveryLines,
  insertCommittedDeliveryTrip,
  insertDeliveryContracts,
  type TestDeliveryContracts,
} from '../test/deliveryTripFixtures.js'
import { bootstrapTestHubs } from '../test/hubFixtures.js'
import { createTestClock, TEST_CLOCK_START, type TestClock } from '../test/testClock.js'
import { clearTestDatabase } from '../test/testDatabase.js'
import { buildTestServerWithServices } from '../test/testServer.js'
import { joinTrader, type TestTrader } from '../test/tradeTripFixtures.js'
import type { AppServices } from '../types/api.js'
import { processDueDomainEventsOnce } from './domain-events.service.js'

/**
 * Acceptance tests of delivery trips in the station settle (roadmap item P6-17, ADR-0011,
 * section 7): with trip rows inserted by the test, as the delivery commit of P6-18 will write
 * them, the reward reaches the wallet at `arrive_at` and the freighter is free at `return_at`, on
 * the first read or by the wake event, each once, dated at its instant, from the stored times
 * alone: the settle reads neither the contract nor the contract week. The ledger stays balanced,
 * and its faucet and sink totals explain the money supply.
 */

const runDbTests = process.env.RUN_DB_TESTS === '1'
const T0 = TEST_CLOCK_START.getTime()
/** The outbound leg met a moving cycler; the return leg from the meeting point is shorter. */
const OUT_MS = 20 * 60_000
const BACK_MS = 12 * 60_000
const ARRIVE_AT = T0 + OUT_MS
const RETURN_AT = ARRIVE_AT + BACK_MS
const MEETING_POINT = { x: 3574.8, y: 4072.44 }
/** The reward of the lines of ADR-0011, section 14. */
const REWARD = 42_000
const STARTING_CREDITS = 10_000
const HUB_ID = 'ares_depot'

const ledger = new DrizzleLedger()

type World = {
  app: FastifyInstance
  services: AppServices
  clock: TestClock
  /** The contracts of the week of `T0`. */
  contracts: TestDeliveryContracts
}

/** A server whose agent does not run, with the hubs and the contracts of the week of `T0`. */
async function startWorld(): Promise<World> {
  await clearTestDatabase()
  await bootstrapTestHubs()
  const contracts = await insertDeliveryContracts(weekOf(T0))
  const clock = createTestClock()
  const { app, services } = buildTestServerWithServices({
    checkReadiness: () => Promise.resolve(),
    clock,
  })
  return { app, services, clock, contracts }
}

/**
 * A trader with one freighter (Trade Dock level 1) and 20 metals, whose freighter left at `T0` on
 * a delivery trip to the cycler of a week.
 */
async function joinWithDelivery(
  world: World,
  contracts: TestDeliveryContracts = world.contracts,
): Promise<TestTrader> {
  const trader = await joinTrader(world.app, { inventory: { metals: 20 } })
  await insertCommittedDeliveryTrip({
    stationId: trader.stationId,
    playerId: trader.playerId,
    contractWeekId: contracts.contractWeekId,
    launchedAt: T0,
    outMs: OUT_MS,
    backMs: BACK_MS,
    meetingPoint: MEETING_POINT,
    lines: exampleDeliveryLines(contracts),
  })
  return trader
}

async function wallet(world: World, trader: TestTrader): Promise<WalletResponse> {
  const response = await world.app.inject({
    method: 'GET',
    url: '/v1/wallet',
    headers: { cookie: trader.cookie },
  })
  expect(response.statusCode).toBe(200)
  return response.json<WalletResponse>()
}

/** Commits a trip that sells 10 metals at the hub: it needs a free freighter. */
function sendFreighterToHub(world: World, trader: TestTrader): Promise<LightMyRequestResponse> {
  return world.app.inject({
    method: 'POST',
    url: '/v1/trade/trips',
    headers: { cookie: trader.cookie },
    payload: {
      hub_id: HUB_ID,
      lines: [{ resource_id: 'metals', side: 'sale', quantity: 10, limit_total_credits: 0 }],
    },
  })
}

/** The journal rows of delivery trips. */
async function deliveryJournal(stationId: string) {
  const result = await pool.query<{ event_type: string; description: string; occurred_at: Date }>(
    `select event_type, description, occurred_at from player_journal_entries
     where station_id = $1 and event_type like 'station.contract.%' order by occurred_at, id`,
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

/** The phases of the station's delivery trips. */
async function deliveryPhases(stationId: string): Promise<string[]> {
  const result = await pool.query<{ phase: string }>(
    'select phase from trade_trips where station_id = $1 and contract_week_id is not null',
    [stationId],
  )
  return result.rows.map((row) => row.phase)
}

/**
 * Checks that the ledger is balanced (the balances of all accounts sum to zero, and every balance
 * is the sum of its account's entries), and that the money supply, the sum of the wallet and
 * transit balances, equals the faucet totals minus the sink totals of `moneySupplyReport`.
 */
async function expectLedgerBalanced(world: World): Promise<void> {
  const result = await pool.query<{ total: string; mismatched: string; supply: string }>(
    `select (select coalesce(sum(balance), 0) from accounts)::text as total,
            (select count(*) from accounts a
              where a.balance <> (select coalesce(sum(amount), 0) from ledger_entries e
                                  where e.account_id = a.id))::text as mismatched,
            (select coalesce(sum(balance), 0) from accounts
              where kind in ('wallet', 'transit'))::text as supply`,
  )
  expect(result.rows[0]).toMatchObject({ total: '0', mismatched: '0' })
  const report = await world.services.db.transaction((tx) =>
    ledger.moneySupplyReport(tx, { from: null, to: new Date(RETURN_AT + 365 * 86_400_000) }),
  )
  const net = report.totals.reduce((sum, { kind, credits }) => {
    const tag = ledgerEntryTag(kind)
    return tag === 'faucet' ? sum + credits : tag === 'sink' ? sum - credits : sum
  }, 0)
  expect(report.closingMoneySupply).toBe(net)
  expect(String(report.closingMoneySupply)).toBe(result.rows[0]?.supply)
  expect(report.totals.find((total) => total.kind === 'contract_reward')?.credits).toBeGreaterThan(
    0,
  )
}

/** Runs the worker's processor until nothing is due at the clock time. */
async function runWorker(services: AppServices): Promise<void> {
  while ((await processDueDomainEventsOnce(services)) > 0) {
    // Each pass settles the due wake rows; a settle may move a wake row to a later due time.
  }
}

describe('delivery trips in the settle', () => {
  it.runIf(runDbTests)(
    'moves the reward to the wallet on the first read after arrive_at, with a ledger entry and a journal entry dated then',
    async () => {
      const world = await startWorld()
      const ada = await joinWithDelivery(world)

      world.clock.set(new Date(ARRIVE_AT - 1))
      expect(await wallet(world, ada)).toEqual({
        balance_credits: STARTING_CREDITS,
        in_transit_credits: REWARD,
      })

      world.clock.set(new Date(ARRIVE_AT + 5 * 60_000))
      expect(await wallet(world, ada)).toEqual({
        balance_credits: STARTING_CREDITS + REWARD,
        in_transit_credits: 0,
      })

      const entries = await playerEntries(ada.playerId)
      expect(entries.filter((entry) => entry.kind === 'contract_reward')).toEqual([
        {
          account: 'transit',
          kind: 'contract_reward',
          amount: '30000',
          effective_at: new Date(T0),
        },
        {
          account: 'transit',
          kind: 'contract_reward',
          amount: '12000',
          effective_at: new Date(T0),
        },
      ])
      expect(entries.filter((entry) => entry.kind === 'transit_release')).toEqual([
        {
          account: 'transit',
          kind: 'transit_release',
          amount: String(-REWARD),
          effective_at: new Date(ARRIVE_AT),
        },
        {
          account: 'wallet',
          kind: 'transit_release',
          amount: String(REWARD),
          effective_at: new Date(ARRIVE_AT),
        },
      ])
      expect(await deliveryJournal(ada.stationId)).toEqual([
        {
          event_type: 'station.contract.reward.received.v1',
          description: `Freighter met the Aldrin Cycler: ${REWARD} credits of contract rewards moved to the wallet.`,
          occurred_at: new Date(ARRIVE_AT),
        },
      ])
      expect(await deliveryPhases(ada.stationId)).toEqual(['returning'])
      await expectLedgerBalanced(world)
    },
  )

  it.runIf(runDbTests)(
    'frees the freighter on the first read after the stored return_at and not before',
    async () => {
      const world = await startWorld()
      const ada = await joinWithDelivery(world)

      // One leg after the meeting would be later still: the return leg from the meeting point
      // is the stored one.
      world.clock.set(new Date(RETURN_AT - 1))
      await wallet(world, ada)
      expect(await deliveryPhases(ada.stationId)).toEqual(['returning'])
      const busy = await sendFreighterToHub(world, ada)
      expect(busy.statusCode, busy.body).toBe(409)
      expect(busy.json()).toEqual({ error: 'no_free_freighter' })

      world.clock.set(new Date(RETURN_AT))
      const free = await sendFreighterToHub(world, ada)
      expect(free.statusCode, free.body).toBe(200)
      expect(await deliveryPhases(ada.stationId)).toEqual(['completed'])
      expect(await deliveryJournal(ada.stationId)).toEqual([
        expect.objectContaining({ occurred_at: new Date(ARRIVE_AT) }),
        {
          event_type: 'station.contract.delivery.returned.v1',
          description: 'Freighter returned from the Aldrin Cycler.',
          occurred_at: new Date(RETURN_AT),
        },
      ])
      await expectLedgerBalanced(world)
    },
  )

  it.runIf(runDbTests)('applies neither step twice', async () => {
    const world = await startWorld()
    const ada = await joinWithDelivery(world)
    world.clock.set(new Date(RETURN_AT + 1_000))
    await wallet(world, ada)
    const entries = await playerEntries(ada.playerId)
    const journal = await deliveryJournal(ada.stationId)

    for (const later of [RETURN_AT + 2_000, RETURN_AT + 3_600_000]) {
      world.clock.set(new Date(later))
      expect(await wallet(world, ada)).toEqual({
        balance_credits: STARTING_CREDITS + REWARD,
        in_transit_credits: 0,
      })
    }
    await runWorker(world.services)

    expect(await playerEntries(ada.playerId)).toEqual(entries)
    expect(await deliveryJournal(ada.stationId)).toEqual(journal)
    await expectLedgerBalanced(world)
  })

  it.runIf(runDbTests)(
    'gives the same result with the worker stopped and with the worker running',
    async () => {
      const world = await startWorld()
      const offline = await joinWithDelivery(world)
      const served = await joinWithDelivery(world)
      // One settle sees the trip and schedules the wake at its meeting with the cycler. The trip
      // of the other station waits for its first read.
      await wallet(world, served)
      const wake = await pool.query<{ due_at: Date }>(
        `select due_at from domain_events where station_id = $1 and event_type = 'station.wake.v1'`,
        [served.stationId],
      )
      expect(wake.rows).toEqual([{ due_at: new Date(ARRIVE_AT) }])

      world.clock.set(new Date(ARRIVE_AT + 60_000))
      await runWorker(world.services)
      world.clock.set(new Date(RETURN_AT + 60_000))
      await runWorker(world.services)
      expect(await deliveryPhases(served.stationId)).toEqual(['completed'])
      expect(await deliveryPhases(offline.stationId)).toEqual(['outbound'])

      world.clock.set(new Date(RETURN_AT + 6 * 3_600_000))
      const results = []
      for (const player of [offline, served]) {
        results.push({
          wallet: await wallet(world, player),
          journal: await deliveryJournal(player.stationId),
          entries: await playerEntries(player.playerId),
          phases: await deliveryPhases(player.stationId),
        })
      }
      expect(results[0]).toEqual(results[1])
      expect(results[0]?.wallet).toEqual({
        balance_credits: STARTING_CREDITS + REWARD,
        in_transit_credits: 0,
      })
      await expectLedgerBalanced(world)
    },
  )

  it.runIf(runDbTests)(
    'gives the same result after the test changed the contract rows and the contract week row',
    async () => {
      const world = await startWorld()
      // A second week, whose rows stay as they were.
      const untouchedContracts = await insertDeliveryContracts(weekAfter(weekOf(T0), 1))
      const changed = await joinWithDelivery(world)
      const untouched = await joinWithDelivery(world, untouchedContracts)

      // Neither the reward nor the path of a row can change in play: the settle must not read them.
      await pool.query(
        `update contracts set reward_per_unit = 1, demand_units = 1, budget_credits = 1
         where contract_week_id = $1`,
        [world.contracts.contractWeekId],
      )
      await pool.query(
        `update contract_weeks set entry_x = 0, entry_y = 0, exit_x = 1, exit_y = 1 where id = $1`,
        [world.contracts.contractWeekId],
      )

      world.clock.set(new Date(ARRIVE_AT))
      await wallet(world, changed)
      await wallet(world, untouched)
      world.clock.set(new Date(RETURN_AT + 3_600_000))
      const results = []
      for (const player of [changed, untouched]) {
        results.push({
          wallet: await wallet(world, player),
          journal: await deliveryJournal(player.stationId),
          entries: await playerEntries(player.playerId),
          phases: await deliveryPhases(player.stationId),
        })
      }
      expect(results[0]).toEqual(results[1])
      expect(results[0]?.wallet).toEqual({
        balance_credits: STARTING_CREDITS + REWARD,
        in_transit_credits: 0,
      })
      await expectLedgerBalanced(world)
    },
  )
})
