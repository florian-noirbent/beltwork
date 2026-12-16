import type {
  StationSnapshotResponse,
  TradeQuoteResponse,
  TradeTripCommitResponse,
  TradeTripResponse,
  TradeTripsResponse,
  WalletResponse,
} from '@beltwork/contracts'
import { hubsResponseSchema } from '@beltwork/contracts'
import {
  quoteTrip,
  saleCommissionRate,
  tradeTripLegMs,
  type TradeLine,
  type TripQuote,
} from '@beltwork/domain'
import { parseGameCatalog, type MarketGuards } from '@beltwork/game-config'
import type { FastifyInstance } from 'fastify'
import type { LightMyRequestResponse } from 'fastify'
import { describe, expect, it } from 'vitest'
import { hubStateOf, type HubsConfig } from '../application/hub/hub-commodities.js'
import { db, pool } from '../db/client.js'
import { apiGameConfigFromCatalog } from '../game-config.js'
import { hubPorts } from '../services/hub.service.js'
import { processDueDomainEventsOnce } from '../services/domain-events.service.js'
import {
  bootstrapTestHubs,
  commitTestHubTrade,
  hubsConfigWith,
  testHubsConfig,
} from '../test/hubFixtures.js'
import { createTestClock, TEST_CLOCK_START, type TestClock } from '../test/testClock.js'
import { clearTestDatabase } from '../test/testDatabase.js'
import { testGameConfig } from '../test/testGameConfig.js'
import { buildTestServerWithServices } from '../test/testServer.js'
import { joinTrader, type TestTrader } from '../test/tradeTripFixtures.js'
import type { AppServices, BuildServerOptions } from '../types/api.js'

/**
 * Route tests of the trade commands (roadmap item P6-05, ADR-0009): the quote of
 * `POST /v1/hubs/:hubId/quotes`, the commit of `POST /v1/trade/trips` and the list of
 * `GET /v1/trade/trips`, against real Postgres with the injected clock. Every player here is a
 * guest, who trades like anyone (D13). The contract test (`contracts.test.ts`) checks every
 * declared response body; these check the rules.
 */

const runDbTests = process.env.RUN_DB_TESTS === '1'
const T0 = TEST_CLOCK_START.getTime()
const HUB_ID = 'ares_depot'
const HOUR_MS = 3_600_000
/** Generous limits: a sale accepts any proceeds, a purchase any cost up to this. */
const ANY_PROCEEDS = 0
const ANY_COST = 100_000_000

type World = {
  readonly app: FastifyInstance
  readonly services: AppServices
  readonly clock: TestClock
}

/**
 * A server whose agent does not run, with the hubs bootstrapped, at `TEST_CLOCK_START`.
 *
 * @param options The hubs to bootstrap (default: the repository's) and server overrides.
 */
async function startWorld(
  options: { hubs?: HubsConfig; server?: Partial<BuildServerOptions> } = {},
): Promise<World> {
  await clearTestDatabase()
  await bootstrapTestHubs(options.hubs ?? testHubsConfig)
  const clock = createTestClock()
  const { app, services } = buildTestServerWithServices({
    checkReadiness: () => Promise.resolve(),
    clock,
    ...options.server,
  })
  return { app, services, clock }
}

function sale(resourceId: string, quantity: number, limit = ANY_PROCEEDS) {
  return { resource_id: resourceId, side: 'sale', quantity, limit_total_credits: limit } as const
}

function purchase(resourceId: string, quantity: number, limit = ANY_COST) {
  return {
    resource_id: resourceId,
    side: 'purchase',
    quantity,
    limit_total_credits: limit,
  } as const
}

type LineBody = ReturnType<typeof sale> | ReturnType<typeof purchase>

function quote(
  world: World,
  trader: TestTrader,
  lines: readonly Omit<LineBody, 'limit_total_credits'>[],
  hubId = HUB_ID,
): Promise<LightMyRequestResponse> {
  return world.app.inject({
    method: 'POST',
    url: `/v1/hubs/${hubId}/quotes`,
    headers: { cookie: trader.cookie },
    payload: {
      lines: lines.map(({ resource_id, side, quantity }) => ({ resource_id, side, quantity })),
    },
  })
}

function commit(
  world: World,
  trader: TestTrader,
  lines: readonly LineBody[],
  options: { hubId?: string; key?: string } = {},
): Promise<LightMyRequestResponse> {
  return world.app.inject({
    method: 'POST',
    url: '/v1/trade/trips',
    headers: {
      cookie: trader.cookie,
      ...(options.key === undefined ? {} : { 'idempotency-key': options.key }),
    },
    payload: { hub_id: options.hubId ?? HUB_ID, lines },
  })
}

function expectStatus(response: LightMyRequestResponse, status: number): void {
  expect(response.statusCode, response.body).toBe(status)
}

/** The body of a committed trip to a hub, its trip narrowed to a trip to a hub. */
async function committed(
  response: Promise<LightMyRequestResponse>,
): Promise<TradeTripCommitResponse & { trip: TradeTripResponse }> {
  const answered = await response
  expectStatus(answered, 200)
  const body = answered.json<TradeTripCommitResponse>()
  const { trip } = body
  if (trip.destination !== 'hub') {
    throw new Error(`expected a trip to a hub, got one to ${trip.destination}`)
  }
  return { ...body, trip }
}

async function quoted(response: Promise<LightMyRequestResponse>) {
  const answered = await response
  expectStatus(answered, 200)
  return answered.json<TradeQuoteResponse>()
}

/** The quote the domain gives for lines at the hub's stored stocks, at a commission rate. */
async function expectedQuote(
  lines: readonly TradeLine[],
  commissionRate: number,
): Promise<TripQuote> {
  const hub = testHubsConfig.hubs.find((candidate) => candidate.id === HUB_ID)
  if (!hub) {
    throw new Error(`no hub ${HUB_ID}`)
  }
  const stored = await hubPorts({ db }).transactions.run((tx) =>
    hubPorts({ db }).hubRepository.listCommodities(tx, HUB_ID),
  )
  // The prices of lines within the guards, which do not change a price.
  const result = quoteTrip(hubStateOf(hub, stored), lines, commissionRate, null)
  if (!result.ok) {
    throw new Error(JSON.stringify(result.refusal))
  }
  return result.quote
}

/**
 * The game config of a server whose `market_guards` differ from the repository's.
 *
 * @param guards The values to replace.
 * @returns Server options with the changed catalog.
 */
function serverWithGuards(guards: Partial<MarketGuards>): Partial<BuildServerOptions> {
  const { hubs } = testGameConfig.catalog.config
  return apiGameConfigFromCatalog(
    parseGameCatalog({
      ...testGameConfig.catalog.config,
      hubs: { ...hubs, market_guards: { ...hubs.market_guards, ...guards } },
    }),
  )
}

/** Guards as wide as the schema allows: one line or one window may take the whole target stock. */
const WIDEST_GUARDS: Partial<MarketGuards> = { max_trade_ratio: 1, max_player_buy_ratio: 1 }

/** The commission rate of a Trade Dock at a level, under the test config. */
function rateAt(level: number): number {
  return saleCommissionRate(testGameConfig.tradeDock, level)
}

function legMsOf(trader: TestTrader): number {
  const hub = testHubsConfig.hubs.find((candidate) => candidate.id === HUB_ID)
  if (!hub) {
    throw new Error(`no hub ${HUB_ID}`)
  }
  return tradeTripLegMs(trader.position, hub, testGameConfig.tradeDock.freighter)
}

async function stockOf(resourceId: string, hubId = HUB_ID): Promise<number> {
  const result = await pool.query<{ stock: string }>(
    'select stock::text from hub_commodities where hub_id = $1 and resource_id = $2',
    [hubId, resourceId],
  )
  return Number(result.rows[0]?.stock)
}

async function wallet(world: World, trader: TestTrader): Promise<WalletResponse> {
  const response = await world.app.inject({
    method: 'GET',
    url: '/v1/wallet',
    headers: { cookie: trader.cookie },
  })
  expectStatus(response, 200)
  return response.json<WalletResponse>()
}

async function inventoryOf(world: World, trader: TestTrader, resourceId: string): Promise<number> {
  const response = await world.app.inject({
    method: 'GET',
    url: '/v1/station',
    headers: { cookie: trader.cookie },
  })
  expectStatus(response, 200)
  return (
    response
      .json<StationSnapshotResponse>()
      .inventory.find((item) => item.resource_key === resourceId)?.amount ?? 0
  )
}

async function listTrips(world: World, trader: TestTrader): Promise<TradeTripsResponse> {
  const response = await world.app.inject({
    method: 'GET',
    url: '/v1/trade/trips',
    headers: { cookie: trader.cookie },
  })
  expectStatus(response, 200)
  return response.json<TradeTripsResponse>()
}

/**
 * Every row a commit writes or changes, in a form that compares equal when nothing changed: the
 * hub stocks, the trips and their lines, the hub history, the ledger, the balances, the inventory,
 * the journal and the stored idempotency keys.
 */
async function tradeRows(): Promise<unknown> {
  const queries = {
    stocks: 'select hub_id, resource_id, stock::text from hub_commodities order by 1, 2',
    trips: 'select id, phase from trade_trips order by id',
    lines: 'select trip_id, resource_id, total_credits::text from trade_trip_lines order by 1, 2',
    hubTrades: 'select id, stock_after::text from hub_trades order by id',
    entries: 'select count(*)::int as count from ledger_entries',
    balances: 'select id, balance::text from accounts order by id',
    inventory: 'select station_id, resource_key, amount::text from station_inventory order by 1, 2',
    journal:
      "select count(*)::int as count from player_journal_entries where event_type like 'station.trade.%'",
    keys: 'select count(*)::int as count from idempotency_keys',
  }
  const rows: Record<string, unknown> = {}
  for (const [name, text] of Object.entries(queries)) {
    rows[name] = (await pool.query(text)).rows
  }
  return rows
}

/** Runs every due wake event, as a running worker would. */
async function runWorker(services: AppServices): Promise<void> {
  while ((await processDueDomainEventsOnce(services)) > 0) {
    // Each pass settles the due wake rows; a settle may move a wake row to a later due time.
  }
}

describe.runIf(runDbTests)('trade routes', () => {
  describe('trips', () => {
    it('commits a sale trip: the goods leave, the proceeds wait in transit, the stock rises', async () => {
      const world = await startWorld()
      const trader = await joinTrader(world.app, { inventory: { metals: 300 } })
      const expected = await expectedQuote(
        [{ resourceId: 'metals', side: 'sale', quantity: 300 }],
        rateAt(1),
      )
      const [line] = expected.lines
      const net = expected.grossProceedsCredits - expected.commissionCredits
      const legMs = legMsOf(trader)

      const body = await committed(commit(world, trader, [sale('metals', 300)]))

      expect(body).toEqual({
        trip: {
          id: expect.any(String) as string,
          destination: 'hub',
          hub_id: HUB_ID,
          phase: 'outbound',
          launched_at: new Date(T0).toISOString(),
          arrive_at: new Date(T0 + legMs).toISOString(),
          return_at: new Date(T0 + 2 * legMs).toISOString(),
          transit_credits: net,
          lines: [
            {
              resource_id: 'metals',
              side: 'sale',
              quantity: 300,
              total_credits: line?.totalCredits,
              commission_credits: line?.commissionCredits,
            },
          ],
        },
        wallet: { balance_credits: 10_000, in_transit_credits: net },
      })
      expect(await stockOf('metals')).toBe(20_300)
      expect(await inventoryOf(world, trader, 'metals')).toBe(0)
      expect((await listTrips(world, trader)).trips).toEqual([body.trip])
    })

    it('commits a purchase trip: the wallet pays at once, the goods come home at the return', async () => {
      const world = await startWorld()
      const trader = await joinTrader(world.app)
      const expected = await expectedQuote(
        [{ resourceId: 'water', side: 'purchase', quantity: 50 }],
        rateAt(1),
      )
      const waterBefore = await inventoryOf(world, trader, 'water')

      const body = await committed(commit(world, trader, [purchase('water', 50)]))

      expect(body.trip.transit_credits).toBe(0)
      expect(body.trip.lines[0]).toMatchObject({
        total_credits: expected.purchaseCostCredits,
        commission_credits: 0,
      })
      expect(body.wallet).toEqual({
        balance_credits: 10_000 - expected.purchaseCostCredits,
        in_transit_credits: 0,
      })
      expect(await stockOf('water')).toBe(20_000 - 50)
      expect(await inventoryOf(world, trader, 'water')).toBe(waterBefore)
    })

    it('pays the purchase of a mixed trip from its own proceeds first', async () => {
      const world = await startWorld()
      const trader = await joinTrader(world.app, { inventory: { metal_plates: 200 } })
      const lines: TradeLine[] = [
        { resourceId: 'metal_plates', side: 'sale', quantity: 200 },
        { resourceId: 'water', side: 'purchase', quantity: 300 },
      ]
      const expected = await expectedQuote(lines, rateAt(1))
      const net = expected.grossProceedsCredits - expected.commissionCredits
      // The proceeds cover the purchase, so the wallet keeps its 10 000 credits.
      expect(net).toBeGreaterThan(expected.purchaseCostCredits)

      const body = await committed(
        commit(world, trader, [sale('metal_plates', 200), purchase('water', 300)]),
      )

      expect(body.wallet).toEqual({
        balance_credits: 10_000,
        in_transit_credits: net - expected.purchaseCostCredits,
      })
      const entries = await pool.query<{ kind: string; account: string; amount: string }>(
        `select e.kind, a.kind as account, e.amount::text from ledger_entries e
         join accounts a on a.id = e.account_id
         where e.kind <> 'starting_grant' order by e.id`,
      )
      expect(entries.rows).toEqual([
        { kind: 'hub_sale', account: 'hub', amount: String(-expected.grossProceedsCredits) },
        { kind: 'hub_sale', account: 'transit', amount: String(expected.grossProceedsCredits) },
        { kind: 'commission', account: 'transit', amount: String(-expected.commissionCredits) },
        { kind: 'commission', account: 'hub', amount: String(expected.commissionCredits) },
        {
          kind: 'hub_purchase',
          account: 'transit',
          amount: String(-expected.purchaseCostCredits),
        },
        { kind: 'hub_purchase', account: 'hub', amount: String(expected.purchaseCostCredits) },
      ])
      const history = await pool.query<{ resource_id: string; kind: string; quantity: string }>(
        'select resource_id, kind, quantity::text from hub_trades where kind <> $1 order by id',
        ['retune'],
      )
      expect(history.rows).toEqual([
        { resource_id: 'metal_plates', kind: 'sale', quantity: '200' },
        { resource_id: 'water', kind: 'purchase', quantity: '300' },
      ])
      const journal = await pool.query<{ event_type: string; description: string }>(
        `select event_type, description from player_journal_entries
         where event_type = 'station.trade.trip.committed.v1'`,
      )
      expect(journal.rows).toEqual([
        {
          event_type: 'station.trade.trip.committed.v1',
          description:
            'Freighter left for Ares Freight Depot: selling Metal Plates x200, buying Water x300.',
        },
      ])
    })

    it('gives a player who stays offline the proceeds at arrive_at and the goods at return_at', async () => {
      for (const workerRuns of [false, true]) {
        const world = await startWorld()
        const trader = await joinTrader(world.app, { inventory: { metal_plates: 100 } })
        const body = await committed(
          commit(world, trader, [sale('metal_plates', 100), purchase('water', 50)]),
        )
        const arriveAt = Date.parse(body.trip.arrive_at)
        const returnAt = Date.parse(body.trip.return_at)
        const waterBefore = 200
        const read = async () => {
          if (workerRuns) {
            await runWorker(world.services)
          }
          return {
            wallet: await wallet(world, trader),
            water: await inventoryOf(world, trader, 'water'),
          }
        }

        world.clock.set(new Date(arriveAt - 1))
        expect(await read(), `${workerRuns}`).toEqual({
          wallet: { balance_credits: 10_000, in_transit_credits: body.trip.transit_credits },
          water: waterBefore,
        })
        world.clock.set(new Date(arriveAt))
        expect(await read(), `${workerRuns}`).toEqual({
          wallet: { balance_credits: 10_000 + body.trip.transit_credits, in_transit_credits: 0 },
          water: waterBefore,
        })
        world.clock.set(new Date(returnAt))
        expect((await read()).water, `${workerRuns}`).toBe(waterBefore + 50)
        const release = await pool.query<{ effective_at: Date }>(
          `select effective_at from ledger_entries where kind = 'transit_release' limit 1`,
        )
        expect(release.rows[0]?.effective_at).toEqual(new Date(arriveAt))
        expect((await listTrips(world, trader)).trips.map((trip) => trip.phase)).toEqual([
          'completed',
        ])
      }
    })

    it('names the arrival as the next change and keeps the wake row at the arrival, then the return', async () => {
      // Roadmap item P3-08: the arrival and the return are stored at commit, and the trade trip
      // term is not quiet, so the station's wake is due at each of them.
      const world = await startWorld()
      const trader = await joinTrader(world.app, { inventory: { metals: 10 } })
      const body = await committed(commit(world, trader, [sale('metals', 10)]))
      const arriveAt = Date.parse(body.trip.arrive_at)
      const returnAt = Date.parse(body.trip.return_at)
      const wakeDueTimes = async () =>
        (
          await pool.query<{ due_at: Date }>(
            `select due_at from domain_events where event_type = 'station.wake.v1' order by due_at`,
          )
        ).rows.map((row) => row.due_at.getTime())
      const nextChangeAt = async () => {
        const response = await world.app.inject({
          method: 'GET',
          url: '/v1/station',
          headers: { cookie: trader.cookie },
        })
        expectStatus(response, 200)
        return response.json<StationSnapshotResponse>().next_change_at
      }

      expect(await nextChangeAt()).toBe(body.trip.arrive_at)
      expect(await wakeDueTimes()).toEqual([arriveAt])

      world.clock.set(new Date(arriveAt))
      await runWorker(world.services)
      expect(await wakeDueTimes()).toEqual([returnAt])
      expect(await nextChangeAt()).toBe(body.trip.return_at)

      world.clock.set(new Date(returnAt))
      await runWorker(world.services)
      for (const dueAt of await wakeDueTimes()) {
        expect(dueAt).toBeGreaterThan(returnAt)
      }
    })

    it('lists the active trips and the latest completed ones, newest first', async () => {
      const world = await startWorld()
      const trader = await joinTrader(world.app, {
        tradeDockLevel: 3,
        inventory: { metals: 30 },
      })
      const first = await committed(commit(world, trader, [sale('metals', 10)]))
      world.clock.set(new Date(Date.parse(first.trip.return_at)))
      const second = await committed(commit(world, trader, [sale('metals', 10)]))
      world.clock.advance(1)
      const third = await committed(commit(world, trader, [sale('metals', 10)]))

      const { trips } = await listTrips(world, trader)

      expect(trips.map((trip) => [trip.id, trip.phase])).toEqual([
        [third.trip.id, 'outbound'],
        [second.trip.id, 'outbound'],
        [first.trip.id, 'completed'],
      ])
    })
  })

  describe('idempotency', () => {
    it('answers a replayed key with the first response, and commits one trip and one trade', async () => {
      const world = await startWorld()
      const trader = await joinTrader(world.app, { inventory: { metals: 100 } })

      const first = await committed(commit(world, trader, [sale('metals', 100)], { key: 'trip-1' }))
      const rows = await tradeRows()
      world.clock.advance(HOUR_MS)
      const replay = await committed(
        commit(world, trader, [sale('metals', 100)], { key: 'trip-1' }),
      )

      expect(replay).toEqual(first)
      expect(await tradeRows()).toEqual(rows)
      expect((await listTrips(world, trader)).trips).toHaveLength(1)
      const history = await pool.query('select id from hub_trades where kind = $1', ['sale'])
      expect(history.rows).toHaveLength(1)
      expect(await stockOf('metals')).toBe(20_100)
    })

    it('refuses the key for another request with 422 and changes no row', async () => {
      const world = await startWorld()
      const trader = await joinTrader(world.app, { inventory: { metals: 100 } })
      await committed(commit(world, trader, [sale('metals', 50)], { key: 'trip-1' }))
      const rows = await tradeRows()

      const reused = await commit(world, trader, [sale('metals', 40)], { key: 'trip-1' })

      expectStatus(reused, 422)
      expect(reused.json()).toEqual({ error: 'idempotency_key_reused' })
      expect(await tradeRows()).toEqual(rows)
    })
  })

  describe('prices', () => {
    it('gives the same totals at commit as the quote, however far the clock moved, when nobody traded', async () => {
      const world = await startWorld()
      const trader = await joinTrader(world.app, { inventory: { metal_plates: 150 } })
      const lines = [sale('metal_plates', 150), purchase('water', 250)]

      const estimate = await quoted(quote(world, trader, lines))
      // Twenty days: far, yet inside the thirty days of the session.
      world.clock.advance(20 * 24 * HOUR_MS)
      const limits = estimate.lines.map((line, index) => ({
        ...lines[index],
        limit_total_credits: line.total_credits,
      })) as LineBody[]
      const body = await committed(commit(world, trader, limits))

      expect(body.trip.lines.map((line) => [line.total_credits, line.commission_credits])).toEqual(
        estimate.lines.map((line) => [line.total_credits, line.commission_credits]),
      )
      expect(estimate).toMatchObject({
        hub_id: HUB_ID,
        commission_rate: rateAt(1),
        leg_duration_ms: legMsOf(trader),
        lines: [
          { max_quantity: 12_000 - 5_000, stock_after_units: 5_150 },
          { max_quantity: 20_000, stock_after_units: 19_750 },
        ],
      })
      const [saleLine] = estimate.lines
      expect(saleLine?.average_unit_price_credits).toBe((saleLine?.total_credits ?? 0) / 150)
    })

    it('serves in the hub list what a client needs to price the lines as the quote route does', async () => {
      const world = await startWorld()
      const other = await joinTrader(world.app, { inventory: { metal_plates: 500 } })
      // A trade first, so that the stocks are off their targets and every parameter counts.
      await committed(commit(world, other, [sale('metal_plates', 500), purchase('water', 300)]))
      const trader = await joinTrader(world.app, { tradeDockLevel: 3 })
      const lines = [sale('metal_plates', 150), purchase('water', 250)]

      const listed = await world.app.inject({
        method: 'GET',
        url: '/v1/hubs',
        headers: { cookie: trader.cookie },
      })
      expectStatus(listed, 200)
      const market = hubsResponseSchema.parse(listed.json())
      const hub = market.hubs.find((candidate) => candidate.id === HUB_ID)
      // The hub state built from the response alone, as the web client builds it.
      const hubState = new Map(
        (hub?.commodities ?? []).map((commodity) => [
          commodity.resource_id,
          {
            parameters: {
              targetStock: commodity.target_stock_units,
              maxStock: commodity.max_stock_units,
              basePrice: commodity.base_price_credits,
              elasticity: commodity.elasticity,
              spread: commodity.spread,
              hubBuys: commodity.hub_buys,
            },
            stock: commodity.stock_units,
          },
        ]),
      )
      const priced = quoteTrip(
        hubState,
        lines.map((line) => ({
          resourceId: line.resource_id,
          side: line.side,
          quantity: line.quantity,
        })),
        market.trade_dock?.commission_rate ?? Number.NaN,
        null,
      )
      const estimate = await quoted(quote(world, trader, lines))

      expect(priced.ok).toBe(true)
      expect(
        (priced.ok ? priced.quote.lines : []).map((line) => [
          line.resourceId,
          line.totalCredits,
          line.commissionCredits,
        ]),
      ).toEqual(
        estimate.lines.map((line) => [
          line.resource_id,
          line.total_credits,
          line.commission_credits,
        ]),
      )
      expect(market.trade_dock?.commission_rate).toBe(estimate.commission_rate)
      expect(hub?.leg_duration_ms).toBe(estimate.leg_duration_ms)
    })

    it('refuses a commit whose limit no longer holds after another player traded, and changes no row', async () => {
      const world = await startWorld()
      const first = await joinTrader(world.app, { inventory: { metal_plates: 500 } })
      const second = await joinTrader(world.app, { inventory: { metal_plates: 500 } })
      const estimate = await quoted(quote(world, second, [sale('metal_plates', 100)]))
      const limit = estimate.lines[0]?.total_credits ?? 0
      await committed(commit(world, first, [sale('metal_plates', 500)]))
      const rows = await tradeRows()
      const fresh = await expectedQuote(
        [{ resourceId: 'metal_plates', side: 'sale', quantity: 100 }],
        rateAt(1),
      )

      const refused = await commit(world, second, [sale('metal_plates', 100, limit)])

      expectStatus(refused, 409)
      expect(refused.json()).toEqual({
        error: 'price_moved',
        details: [
          {
            message: expect.stringContaining('worse than its limit') as string,
            path: ['lines', 0],
            resource_id: 'metal_plates',
            side: 'sale',
            quantity: 100,
            total_credits: fresh.grossProceedsCredits,
            commission_credits: fresh.commissionCredits,
            limit_total_credits: limit,
            moved: true,
          },
        ],
      })
      expect(fresh.grossProceedsCredits).toBeLessThan(limit)
      expect(await tradeRows()).toEqual(rows)
    })

    it('gives a second seller a lower price as soon as the first committed, long before the first freighter arrives', async () => {
      const world = await startWorld()
      const first = await joinTrader(world.app, { inventory: { metal_plates: 300 } })
      const second = await joinTrader(world.app, { inventory: { metal_plates: 300 } })
      const before = await quoted(quote(world, second, [sale('metal_plates', 300)]))

      const firstTrip = await committed(commit(world, first, [sale('metal_plates', 300)]))
      world.clock.advance(1_000)
      expect(Date.parse(firstTrip.trip.arrive_at)).toBeGreaterThan(world.clock.now().getTime())
      const after = await quoted(quote(world, second, [sale('metal_plates', 300)]))
      const secondTrip = await committed(commit(world, second, [sale('metal_plates', 300)]))

      expect(firstTrip.trip.lines[0]?.total_credits).toBe(before.lines[0]?.total_credits)
      expect(after.lines[0]?.total_credits).toBeLessThan(before.lines[0]?.total_credits ?? 0)
      expect(secondTrip.trip.lines[0]?.total_credits).toBe(after.lines[0]?.total_credits)
      expect(await stockOf('metal_plates')).toBe(5_600)
    })

    it('charges the commission floor when the Trade Dock level rate is below it', async () => {
      const floor = 0.05
      const catalog = parseGameCatalog({
        ...testGameConfig.catalog.config,
        hubs: { ...testGameConfig.catalog.config.hubs, min_commission_rate: floor },
      })
      const world = await startWorld({ server: apiGameConfigFromCatalog(catalog) })
      // Level 10 has a rate of 0.06 - 9 * 0.004 = 0.024, below the floor.
      expect(rateAt(10)).toBeLessThan(floor)
      const trader = await joinTrader(world.app, {
        tradeDockLevel: 10,
        inventory: { metal_plates: 100 },
      })
      const expected = await expectedQuote(
        [{ resourceId: 'metal_plates', side: 'sale', quantity: 100 }],
        floor,
      )
      // Priced on the same stock, before the commit moves it, so only the rate differs.
      const atLevelRate = await expectedQuote(
        [{ resourceId: 'metal_plates', side: 'sale', quantity: 100 }],
        rateAt(10),
      )

      const estimate = await quoted(quote(world, trader, [sale('metal_plates', 100)]))
      const body = await committed(commit(world, trader, [sale('metal_plates', 100)]))

      expect(estimate.commission_rate).toBe(floor)
      expect(body.trip.lines[0]?.commission_credits).toBe(expected.commissionCredits)
      expect(expected.commissionCredits).toBeGreaterThan(atLevelRate.commissionCredits)
    })

    it('charges the rate of the Trade Dock level when it is above the floor', async () => {
      const world = await startWorld()
      const trader = await joinTrader(world.app, {
        tradeDockLevel: 10,
        inventory: { metal_plates: 100 },
      })
      const expected = await expectedQuote(
        [{ resourceId: 'metal_plates', side: 'sale', quantity: 100 }],
        rateAt(10),
      )

      const body = await committed(commit(world, trader, [sale('metal_plates', 100)]))

      expect(body.trip.lines[0]?.commission_credits).toBe(expected.commissionCredits)
    })
  })

  describe('stock limits', () => {
    it('refuses a sale above max_stock with the largest quantity that fits, also beside a valid line', async () => {
      const hubs = hubsConfigWith(HUB_ID, 'metal_plates', { target_stock: 100, max_stock: 150 })
      // The line cap would refuse 60 of a target stock of 100 before the stock limit.
      const world = await startWorld({ hubs, server: serverWithGuards(WIDEST_GUARDS) })
      const trader = await joinTrader(world.app, { inventory: { metal_plates: 60 } })
      const rows = await tradeRows()

      const refused = await commit(world, trader, [purchase('water', 10), sale('metal_plates', 60)])
      const estimate = await quote(world, trader, [purchase('water', 10), sale('metal_plates', 60)])

      for (const response of [refused, estimate]) {
        expectStatus(response, 409)
        expect(response.json()).toEqual({
          error: 'hub_stock_limit',
          details: [
            {
              message: expect.any(String) as string,
              path: ['lines', 1],
              resource_id: 'metal_plates',
              side: 'sale',
              quantity: 60,
              max_quantity: 50,
            },
          ],
        })
      }
      expect(await tradeRows()).toEqual(rows)
      // The largest quantity that fits is accepted.
      await committed(commit(world, trader, [purchase('water', 10), sale('metal_plates', 50)]))
      expect(await stockOf('metal_plates')).toBe(150)
    })

    it('refuses a purchase of more than the stock with the stock as the largest quantity', async () => {
      const hubs = hubsConfigWith(HUB_ID, 'water', {
        target_stock: 80,
        max_stock: 200,
        base_price: 10,
      })
      const world = await startWorld({ hubs, server: serverWithGuards(WIDEST_GUARDS) })
      // Another player's trade leaves 50 of the target stock of 80, within every cap of this one.
      await commitTestHubTrade(
        HUB_ID,
        [{ resourceId: 'water', side: 'purchase', quantity: 30 }],
        new Date(T0),
        hubs,
      )
      const trader = await joinTrader(world.app, { inventory: { metals: 10 } })
      const rows = await tradeRows()

      const refused = await commit(world, trader, [sale('metals', 10), purchase('water', 51)])

      expectStatus(refused, 409)
      expect(refused.json()).toMatchObject({
        error: 'hub_stock_limit',
        details: [{ path: ['lines', 1], resource_id: 'water', side: 'purchase', max_quantity: 50 }],
      })
      expect(await tradeRows()).toEqual(rows)
      await committed(commit(world, trader, [sale('metals', 10), purchase('water', 50)]))
      expect(await stockOf('water')).toBe(0)
    })
  })

  describe('market guards (ADR-0013)', () => {
    /** Water at a target stock of 100 and a base price of 10: 20 units per line, 50 per window. */
    const smallWater = () =>
      hubsConfigWith(HUB_ID, 'water', { target_stock: 100, max_stock: 300, base_price: 10 })

    it('lets a guest complete a sale trip and a purchase trip', async () => {
      const world = await startWorld()
      const trader = await joinTrader(world.app, { inventory: { metals: 100 } })
      const account = await pool.query<{ auth_type: string }>(
        'select auth_type from players where id = $1',
        [trader.playerId],
      )
      expect(account.rows[0]?.auth_type).toBe('guest')
      const waterBefore = await inventoryOf(world, trader, 'water')

      const sold = await committed(commit(world, trader, [sale('metals', 100)]))
      world.clock.set(new Date(sold.trip.return_at))
      const bought = await committed(commit(world, trader, [purchase('water', 40)]))
      world.clock.set(new Date(bought.trip.return_at))

      const trips = (await listTrips(world, trader)).trips
      expect(trips.map((trip) => [trip.id, trip.phase])).toEqual([
        [bought.trip.id, 'completed'],
        [sold.trip.id, 'completed'],
      ])
      expect(await inventoryOf(world, trader, 'metals')).toBe(0)
      expect(await inventoryOf(world, trader, 'water')).toBe(waterBefore + 40)
      expect(await wallet(world, trader)).toEqual({
        balance_credits: 10_000 + sold.trip.transit_credits - bought.trip.lines[0].total_credits,
        in_transit_credits: 0,
      })
    })

    it('refuses a line above max_trade_ratio of the target stock, sale or purchase, and changes no row', async () => {
      const world = await startWorld({ hubs: smallWater() })
      const trader = await joinTrader(world.app, { inventory: { water: 21 } })
      const rows = await tradeRows()

      for (const line of [sale('water', 21), purchase('water', 21)]) {
        const refused = await commit(world, trader, [line])
        const estimate = await quote(world, trader, [line])
        for (const response of [refused, estimate]) {
          expectStatus(response, 409)
          expect(response.json()).toEqual({
            error: 'trade_size_limit',
            details: [
              {
                message: expect.any(String) as string,
                path: ['lines', 0],
                resource_id: 'water',
                side: line.side,
                quantity: 21,
                max_quantity: 20,
              },
            ],
          })
        }
      }
      expect(await tradeRows()).toEqual(rows)
      await committed(commit(world, trader, [sale('water', 20)]))
    })

    it('caps what one player buys of one hub commodity per window, whatever the number of trips', async () => {
      const hubs = smallWater()
      const world = await startWorld({ hubs })
      const trader = await joinTrader(world.app, { tradeDockLevel: 5 })
      const other = await joinTrader(world.app)

      // Three trips: 20 + 20 + 10 = 50, the cap of the window.
      const first = await committed(commit(world, trader, [purchase('water', 20)]))
      world.clock.set(new Date(T0 + 1_000))
      await committed(commit(world, trader, [purchase('water', 20)]))
      world.clock.set(new Date(T0 + 2_000))
      const overCap = await commit(world, trader, [purchase('water', 11)])
      expectStatus(overCap, 409)
      expect(overCap.json()).toMatchObject({
        error: 'player_buy_limit',
        details: [{ path: ['lines', 0], side: 'purchase', quantity: 11, max_quantity: 10 }],
      })
      await committed(commit(world, trader, [purchase('water', 10)]))

      // Once a freighter is home, a fourth trip is still refused, and so is its quote.
      world.clock.set(new Date(first.trip.return_at))
      const rows = await tradeRows()
      for (const response of [
        await commit(world, trader, [purchase('water', 1)]),
        await quote(world, trader, [purchase('water', 1)]),
      ]) {
        expectStatus(response, 409)
        expect(response.json()).toMatchObject({
          error: 'player_buy_limit',
          details: [{ resource_id: 'water', quantity: 1, max_quantity: 0 }],
        })
      }
      expect(await tradeRows()).toEqual(rows)

      // Sales are not capped: the first trip brought 20 home, which go back to the hub. Another
      // player can still buy in the same window.
      await committed(commit(world, trader, [sale('water', 20)]))
      await committed(commit(world, other, [purchase('water', 20)]))

      // The first purchase leaves the window exactly one window after its commit.
      const windowMs = testGameConfig.catalog.config.hubs.market_guards.buy_window_hours * HOUR_MS
      world.clock.set(new Date(T0 + windowMs - 1))
      expectStatus(await quote(world, trader, [purchase('water', 1)]), 409)
      world.clock.set(new Date(T0 + windowMs))
      const room = await quoted(quote(world, trader, [purchase('water', 20)]))
      expect(room.lines[0]?.quantity).toBe(20)
      expectStatus(await quote(world, trader, [purchase('water', 21)]), 409)
    })

    it('holds the cap when one player commits purchases at the same instant', async () => {
      const world = await startWorld({ hubs: smallWater() })
      // A Trade Dock of level 5 has three freighters, so no commit is refused for a freighter.
      const trader = await joinTrader(world.app, { tradeDockLevel: 5 })

      // Three purchases of 20 against a cap of 50: each commit reads the station's purchases under
      // the station lock, so the third to get the lock sees the 40 units of the two before it.
      const answers = await Promise.all(
        [1, 2, 3].map(() => commit(world, trader, [purchase('water', 20)])),
      )

      expect(answers.map((answer) => answer.statusCode).sort()).toEqual([200, 200, 409])
      expect(answers.find((answer) => answer.statusCode === 409)?.json()).toMatchObject({
        error: 'player_buy_limit',
        details: [{ resource_id: 'water', quantity: 20, max_quantity: 10 }],
      })
      const bought = await pool.query<{ units: string }>(
        "select coalesce(sum(quantity), 0)::text as units from trade_trip_lines where side = 'purchase'",
      )
      expect(bought.rows[0]?.units).toBe('40')
      expect(await stockOf('water')).toBe(60)
    })

    it('counts the purchases of each hub apart', async () => {
      const otherHub = testHubsConfig.hubs.find((hub) => hub.id !== HUB_ID)
      expect(otherHub?.commodities.map((commodity) => commodity.resource_id)).toContain('water')
      const world = await startWorld({ hubs: smallWater() })
      // The other hub's water gets the same small caps.
      await pool.query(
        "update hub_commodities set target_stock = 100, max_stock = 300, stock = 100 where hub_id = $1 and resource_id = 'water'",
        [otherHub?.id],
      )
      const trader = await joinTrader(world.app, { tradeDockLevel: 5 })

      await committed(commit(world, trader, [purchase('water', 20)]))
      world.clock.set(new Date(T0 + 1_000))
      await committed(commit(world, trader, [purchase('water', 20)]))
      world.clock.set(new Date(T0 + 2_000))
      await committed(commit(world, trader, [purchase('water', 10)]))

      // The cap of the other hub's water is untouched.
      const elsewhere = await quoted(
        quote(world, trader, [purchase('water', 20)], otherHub?.id ?? ''),
      )
      expect(elsewhere.lines[0]?.quantity).toBe(20)
    })

    it('refuses a sale that would pay nothing after the commission, and changes no row', async () => {
      // At a base price of 1 and a stock near max_stock, a unit sells for less than one credit.
      const hubs = hubsConfigWith(HUB_ID, 'water', { base_price: 1 })
      const world = await startWorld({ hubs })
      await pool.query(
        "update hub_commodities set stock = max_stock - 10 where hub_id = $1 and resource_id = 'water'",
        [HUB_ID],
      )
      const trader = await joinTrader(world.app, { inventory: { water: 1, metals: 10 } })
      const rows = await tradeRows()

      const lines = [sale('metals', 10), sale('water', 1)]
      for (const response of [
        await commit(world, trader, lines),
        await quote(world, trader, lines),
      ]) {
        expectStatus(response, 409)
        expect(response.json()).toEqual({
          error: 'zero_proceeds',
          details: [
            {
              message: expect.any(String) as string,
              path: ['lines', 1],
              resource_id: 'water',
              quantity: 1,
            },
          ],
        })
      }
      expect(await tradeRows()).toEqual(rows)
      await committed(commit(world, trader, [sale('metals', 10)]))
    })
  })

  describe('refusals', () => {
    it('refuses the sale of a commodity the hub does not buy with commodity_not_traded, and changes no row', async () => {
      const hubs = hubsConfigWith(HUB_ID, 'metal_plates', { hub_buys: false })
      const world = await startWorld({ hubs })
      const trader = await joinTrader(world.app, { inventory: { metal_plates: 10 } })
      const rows = await tradeRows()

      const refused = await commit(world, trader, [sale('metal_plates', 10)])
      const estimate = await quote(world, trader, [sale('metal_plates', 10)])

      expectStatus(refused, 409)
      expect(refused.json()).toEqual({ error: 'commodity_not_traded' })
      expectStatus(estimate, 409)
      expect(await tradeRows()).toEqual(rows)
      // The hub still sells it.
      await committed(commit(world, trader, [purchase('metal_plates', 10)]))
    })

    it('refuses a commodity the hub does not list, and a hub that is not configured', async () => {
      const world = await startWorld()
      const trader = await joinTrader(world.app)
      const rows = await tradeRows()

      const unlisted = await commit(world, trader, [purchase('polymer_parts', 1)])
      const unknownHub = await commit(world, trader, [purchase('water', 1)], { hubId: 'nowhere' })
      const unknownQuote = await quote(world, trader, [purchase('water', 1)], 'nowhere')

      expectStatus(unlisted, 409)
      expect(unlisted.json()).toEqual({ error: 'commodity_not_traded' })
      for (const response of [unknownHub, unknownQuote]) {
        expectStatus(response, 404)
        expect(response.json()).toEqual({ error: 'hub_not_found' })
      }
      expect(await tradeRows()).toEqual(rows)
    })

    it('refuses a configured hub that the world bootstrap has not created yet', async () => {
      const created = testHubsConfig.hubs.filter((hub) => hub.id === HUB_ID)
      const missing = testHubsConfig.hubs.find((hub) => hub.id !== HUB_ID)
      if (!missing) {
        throw new Error('the test config needs a second hub')
      }
      const resourceId = missing.commodities[0]?.resource_id ?? ''
      const world = await startWorld({ hubs: { ...testHubsConfig, hubs: created } })
      const trader = await joinTrader(world.app)
      const rows = await tradeRows()

      const refused = await commit(world, trader, [purchase(resourceId, 1)], {
        hubId: missing.id,
        key: 'early',
      })
      const estimate = await quote(world, trader, [purchase(resourceId, 1)], missing.id)

      expectStatus(refused, 404)
      expect(refused.json()).toEqual({ error: 'hub_not_found' })
      // The quote takes no lock and reads no hub row: it finds no stored commodity to price.
      expectStatus(estimate, 409)
      expect(estimate.json()).toEqual({ error: 'commodity_not_traded' })
      expect(await tradeRows()).toEqual(rows)
    })

    it('refuses a station without a Trade Dock, the quote too', async () => {
      const world = await startWorld()
      const trader = await joinTrader(world.app)
      await pool.query(`delete from station_buildings where building_type = 'trade_dock'`)
      const rows = await tradeRows()

      for (const response of [
        await commit(world, trader, [purchase('water', 1)]),
        await quote(world, trader, [purchase('water', 1)]),
      ]) {
        expectStatus(response, 409)
        expect(response.json()).toEqual({ error: 'trade_dock_required' })
      }
      expect(await tradeRows()).toEqual(rows)
    })

    it('refuses a trip while every freighter is away, and accepts one at its return', async () => {
      const world = await startWorld()
      const trader = await joinTrader(world.app, { inventory: { metals: 20 } })
      const away = await committed(commit(world, trader, [sale('metals', 10)]))
      const rows = await tradeRows()

      const refused = await commit(world, trader, [sale('metals', 10)])
      expectStatus(refused, 409)
      expect(refused.json()).toEqual({ error: 'no_free_freighter' })
      expect(await tradeRows()).toEqual(rows)

      world.clock.set(new Date(Date.parse(away.trip.return_at)))
      await committed(commit(world, trader, [sale('metals', 10)]))
    })

    it('refuses more units than the freighter carries on a leg', async () => {
      const world = await startWorld()
      const cargo = testGameConfig.tradeDock.freighter.cargoUnits
      const trader = await joinTrader(world.app, { inventory: { metals: cargo + 1 } })
      const rows = await tradeRows()

      const refused = await commit(world, trader, [sale('metals', cargo + 1)])

      expectStatus(refused, 409)
      expect(refused.json()).toEqual({ error: 'cargo_capacity_exceeded' })
      expect(await tradeRows()).toEqual(rows)
      // A full leg out and a full leg back fit.
      await committed(commit(world, trader, [sale('metals', cargo), purchase('water', cargo)]))
    })

    it('refuses to sell more than the station holds', async () => {
      const world = await startWorld()
      const trader = await joinTrader(world.app, { inventory: { metals: 10 } })
      const rows = await tradeRows()

      const refused = await commit(world, trader, [sale('metals', 11)])

      expectStatus(refused, 409)
      expect(refused.json()).toEqual({ error: 'insufficient_inventory' })
      expect(await tradeRows()).toEqual(rows)
    })

    it('refuses a purchase the proceeds and the wallet cannot pay', async () => {
      const world = await startWorld()
      const trader = await joinTrader(world.app)
      const rows = await tradeRows()

      // More than 3 000 credits a unit: 100 units cost far more than the 10 000 of the wallet.
      const refused = await commit(world, trader, [purchase('station_parts', 100)])

      expectStatus(refused, 409)
      expect(refused.json()).toEqual({ error: 'insufficient_funds' })
      expect(await tradeRows()).toEqual(rows)
    })

    it('refuses a purchase that would not fit in the storage with the freight on its way back', async () => {
      const world = await startWorld()
      const { volumesCm3 } = testGameConfig.stationRules.storage
      expect(volumesCm3.get('water')).toBe(10_000)
      // Storage level 1 holds 60 m3. With the rest of the starting kit (50 metals, 25 conductors
      // and 15 carbon materials, 755 000 cm3) and 5 850 water, 745 000 cm3 are free: 74 water.
      const kitCm3 = 50 * 8_000 + 25 * 7_000 + 15 * 12_000
      expect(
        ['metals', 'conductors', 'carbon_materials'].map((resource) => volumesCm3.get(resource)),
      ).toEqual([8_000, 7_000, 12_000])
      const trader = await joinTrader(world.app, {
        storageLevel: 1,
        tradeDockLevel: 3,
        inventory: { water: 5_850 },
      })
      expect(60_000_000 - 58_500_000 - kitCm3).toBe(745_000)
      // 50 water on their way back leave room for 24.
      await committed(commit(world, trader, [purchase('water', 50)]))
      const rows = await tradeRows()

      const refused = await commit(world, trader, [purchase('water', 25)])

      expectStatus(refused, 409)
      expect(refused.json()).toEqual({ error: 'storage_full' })
      expect(await tradeRows()).toEqual(rows)
    })

    it('refuses a player created before the ledger with wallet_not_found', async () => {
      const world = await startWorld()
      const trader = await joinTrader(world.app, { inventory: { metals: 10 } })
      // A player created before the ledger existed has no wallet (roadmap section 3.8).
      await pool.query('truncate table ledger_entries, accounts')

      const refused = await commit(world, trader, [sale('metals', 10)])

      expectStatus(refused, 404)
      expect(refused.json()).toEqual({ error: 'wallet_not_found' })
    })

    it('refuses a player without a station with station_not_found', async () => {
      const world = await startWorld()
      const trader = await joinTrader(world.app)
      await pool.query('delete from stations')

      for (const response of [
        await commit(world, trader, [purchase('water', 1)]),
        await quote(world, trader, [purchase('water', 1)]),
        await world.app.inject({
          method: 'GET',
          url: '/v1/trade/trips',
          headers: { cookie: trader.cookie },
        }),
      ]) {
        expectStatus(response, 404)
        expect(response.json()).toEqual({ error: 'station_not_found' })
      }
    })

    it('refuses a commodity named twice and a commit line without a limit as invalid_payload', async () => {
      const world = await startWorld()
      const trader = await joinTrader(world.app)

      const twice = await commit(world, trader, [purchase('water', 1), purchase('water', 2)])
      const noLimit = await world.app.inject({
        method: 'POST',
        url: '/v1/trade/trips',
        headers: { cookie: trader.cookie },
        payload: {
          hub_id: HUB_ID,
          lines: [{ resource_id: 'water', side: 'purchase', quantity: 1 }],
        },
      })

      expectStatus(twice, 400)
      expectStatus(noLimit, 400)
    })
  })

  describe('concurrency', () => {
    /** The ledger invariants of ADR-0008 that a commit must keep, read from the rows. */
    async function expectLedgerConsistent(): Promise<void> {
      const unbalanced = await pool.query(
        'select transaction_id from ledger_entries group by transaction_id having sum(amount) <> 0',
      )
      expect(unbalanced.rows).toEqual([])
      const drifted = await pool.query(
        `select a.id from accounts a
         left join ledger_entries e on e.account_id = a.id
         group by a.id, a.balance having a.balance <> coalesce(sum(e.amount), 0)`,
      )
      expect(drifted.rows).toEqual([])
    }

    it('prices two sellers who commit at one hub at the same instant one after the other', async () => {
      const world = await startWorld()
      const first = await joinTrader(world.app, { inventory: { metal_plates: 300 } })
      const second = await joinTrader(world.app, { inventory: { metal_plates: 300 } })
      const line: TradeLine = { resourceId: 'metal_plates', side: 'sale', quantity: 300 }
      const atSeed = await expectedQuote([line], rateAt(1))

      const [one, other] = await Promise.all([
        committed(commit(world, first, [sale('metal_plates', 300)])),
        committed(commit(world, second, [sale('metal_plates', 300)])),
      ])

      // Whoever got the hub lock first sold at the seeded stock, and the other on the stock the
      // first left: no stock update is lost and nobody gets the same price twice.
      expect(await stockOf('metal_plates')).toBe(5_600)
      const totals = [one, other].map((body) => body.trip.lines[0]?.total_credits ?? 0)
      expect(Math.max(...totals)).toBe(atSeed.grossProceedsCredits)
      expect(Math.min(...totals)).toBeLessThan(atSeed.grossProceedsCredits)
      const history = await pool.query<{ total: string; stock_after: string }>(
        `select total_credits::text as total, stock_after::text from hub_trades
         where kind = 'sale' order by id`,
      )
      expect(history.rows).toEqual([
        { total: String(Math.max(...totals)), stock_after: '5300' },
        { total: String(Math.min(...totals)), stock_after: '5600' },
      ])
      await expectLedgerConsistent()
    })

    it('commits one trip for two requests with one key sent at the same instant', async () => {
      const world = await startWorld()
      const trader = await joinTrader(world.app, {
        tradeDockLevel: 3,
        inventory: { metals: 100 },
      })

      const [one, other] = await Promise.all([
        committed(commit(world, trader, [sale('metals', 50)], { key: 'trip-1' })),
        committed(commit(world, trader, [sale('metals', 50)], { key: 'trip-1' })),
      ])

      expect(other).toEqual(one)
      expect((await listTrips(world, trader)).trips).toHaveLength(1)
      expect(await stockOf('metals')).toBe(20_050)
      expect(await inventoryOf(world, trader, 'metals')).toBe(50)
      await expectLedgerConsistent()
    })

    it('gives the one freighter of a station to one of two commits sent at the same instant', async () => {
      const world = await startWorld()
      const trader = await joinTrader(world.app, { inventory: { metals: 100 } })

      const answers = await Promise.all([
        commit(world, trader, [sale('metals', 50)]),
        commit(world, trader, [sale('metals', 50)]),
      ])

      expect(answers.map((answer) => answer.statusCode).sort()).toEqual([200, 409])
      expect(answers.find((answer) => answer.statusCode === 409)?.json()).toEqual({
        error: 'no_free_freighter',
      })
      expect(await stockOf('metals')).toBe(20_050)
      expect(await inventoryOf(world, trader, 'metals')).toBe(50)
      await expectLedgerConsistent()
    })
  })

  describe('metrics', () => {
    it('counts the committed trips and their units, once for a replayed key and never for a refusal', async () => {
      const world = await startWorld()
      const trader = await joinTrader(world.app, {
        tradeDockLevel: 3,
        inventory: { metals: 100 },
      })

      await committed(
        commit(world, trader, [sale('metals', 40), purchase('water', 7)], { key: 'k' }),
      )
      await committed(
        commit(world, trader, [sale('metals', 40), purchase('water', 7)], { key: 'k' }),
      )
      expectStatus(await commit(world, trader, [sale('metals', 1_000)]), 409)

      const text = await world.services.metrics.registry.render()
      expect(text).toContain(`beltwork_trade_trips_committed_total{hub_id="${HUB_ID}"} 1`)
      expect(text).toContain(`beltwork_trade_units_total{hub_id="${HUB_ID}",side="sale"} 40`)
      expect(text).toContain(`beltwork_trade_units_total{hub_id="${HUB_ID}",side="purchase"} 7`)
    })
  })
})
