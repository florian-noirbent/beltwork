import type {
  ContractLeaderboardResponse,
  ContractsResponse,
  DeliveryQuoteResponse,
  DeliveryTripResponse,
  TradeTripCommitResponse,
  TradeTripsResponse,
  WalletResponse,
} from '@beltwork/contracts'
import {
  closestApproach,
  cyclerPath,
  lastDeliveryInstant,
  maxActiveFreighters,
  meetCycler,
  type ContractWeek,
  type CyclerMeeting,
  type Point,
} from '@beltwork/domain'
import { eq, sql } from 'drizzle-orm'
import type { FastifyInstance, LightMyRequestResponse } from 'fastify'
import { describe, expect, it } from 'vitest'
import { db, pool } from '../db/client.js'
import {
  contractContributions,
  contracts,
  contractWeeks,
  hubCommodities,
  stationBuildings,
  tradeTripLines,
  tradeTrips,
} from '../db/schema.js'
import {
  insertContractRow,
  insertWeekRow,
  templateOf,
  testContractRules,
  weekAfter,
} from '../test/contractFixtures.js'
import {
  DELIVERY_TEST_WEEK,
  EXAMPLE_CYCLER_PATH,
  insertDeliveryContracts,
  type TestDeliveryContracts,
} from '../test/deliveryTripFixtures.js'
import { bootstrapTestHubs } from '../test/hubFixtures.js'
import {
  beginHeldTransaction,
  holdCyclerLock,
  holdHubLock,
  waitUntilBlockedBy,
} from '../test/rowLocks.js'
import { createTestClock, type TestClock } from '../test/testClock.js'
import { clearTestDatabase } from '../test/testDatabase.js'
import { testGameConfig } from '../test/testGameConfig.js'
import { buildTestServerWithServices } from '../test/testServer.js'
import { joinTrader, TEST_TRADE_DOCK_SLOT, type TestTrader } from '../test/tradeTripFixtures.js'
import type { AppServices } from '../types/api.js'

/**
 * Route tests of the delivery contracts (roadmap item P6-18, ADR-0011): the reads of
 * `GET /v1/contracts` and `GET /v1/contracts/:contractId/leaderboard`, the quote of
 * `POST /v1/contracts/quotes` and the delivery commit of `POST /v1/trade/trips` with the
 * destination `cycler`, against real Postgres with the injected clock. Every player here is a
 * guest, who delivers like anyone (D13). The contract test (`contracts.test.ts`) checks every
 * declared response body; these check the rules.
 */

const runDbTests = process.env.RUN_DB_TESTS === '1'
const WEEK = DELIVERY_TEST_WEEK
/** Wednesday 2027-01-06 at 12:00 UTC, the commit of ADR-0011, section 14. */
const WEDNESDAY_NOON = Date.parse('2027-01-06T12:00:00.000Z')
const HOUR_MS = 3_600_000
const FREIGHTER_SPEED = testGameConfig.tradeDock.freighter.moveSpeedUnitsPerMin
const CARGO_UNITS = testGameConfig.tradeDock.freighter.cargoUnits
const GATE = testGameConfig.catalog.config.contracts.min_trade_dock_level
const HUB_ID = 'ares_depot'

type World = {
  readonly app: FastifyInstance
  readonly services: AppServices
  readonly clock: TestClock
  readonly contracts: TestDeliveryContracts
}

/**
 * A server whose agent does not run, with the hubs bootstrapped and the two contracts of ADR-0011,
 * section 14 in {@link WEEK} on the path of that section, its clock at `at`.
 */
async function startWorld(
  options: { readonly at?: number; readonly demandUnits?: number } = {},
): Promise<World> {
  await clearTestDatabase()
  await bootstrapTestHubs()
  const contractRows = await insertDeliveryContracts(WEEK, {
    path: EXAMPLE_CYCLER_PATH,
    ...(options.demandUnits === undefined ? {} : { demandUnits: options.demandUnits }),
  })
  const clock = createTestClock(new Date(options.at ?? WEDNESDAY_NOON))
  const { app, services } = buildTestServerWithServices({
    checkReadiness: () => Promise.resolve(),
    clock,
  })
  return { app, services, clock, contracts: contractRows }
}

/** A guest whose station has a Trade Dock at the gate and the goods of both contracts. */
function joinDeliverer(
  world: World,
  options: { readonly tradeDockLevel?: number; readonly units?: number } = {},
): Promise<TestTrader> {
  const units = options.units ?? 1_000
  return joinTrader(world.app, {
    tradeDockLevel: options.tradeDockLevel ?? GATE,
    inventory: { station_parts: units, rig_kits: units, metal_plates: units },
  })
}

function deliver(contractId: string, quantity: number) {
  return { side: 'deliver', contract_id: contractId, quantity } as const
}

function commitDelivery(
  world: World,
  trader: TestTrader,
  lines: readonly object[],
  options: { readonly key?: string } = {},
): Promise<LightMyRequestResponse> {
  return world.app.inject({
    method: 'POST',
    url: '/v1/trade/trips',
    headers: {
      cookie: trader.cookie,
      ...(options.key === undefined ? {} : { 'idempotency-key': options.key }),
    },
    payload: { destination: 'cycler', lines },
  })
}

function quoteDelivery(
  world: World,
  trader: TestTrader,
  lines: readonly { contract_id: string; quantity: number }[],
): Promise<LightMyRequestResponse> {
  return world.app.inject({
    method: 'POST',
    url: '/v1/contracts/quotes',
    headers: { cookie: trader.cookie },
    payload: { lines },
  })
}

function readContracts(
  world: World,
  trader: TestTrader,
  week?: string,
): Promise<LightMyRequestResponse> {
  return world.app.inject({
    method: 'GET',
    url: week === undefined ? '/v1/contracts' : `/v1/contracts?week=${week}`,
    headers: { cookie: trader.cookie },
  })
}

function readLeaderboard(
  world: World,
  trader: TestTrader,
  contractId: string,
  cursor?: string,
): Promise<LightMyRequestResponse> {
  return world.app.inject({
    method: 'GET',
    url: `/v1/contracts/${contractId}/leaderboard${cursor === undefined ? '' : `?cursor=${cursor}`}`,
    headers: { cookie: trader.cookie },
  })
}

function expectStatus(response: LightMyRequestResponse, status: number): void {
  expect(response.statusCode, response.body).toBe(status)
}

/** The body of a committed delivery trip, its trip narrowed to a delivery trip. */
async function delivered(
  response: Promise<LightMyRequestResponse>,
): Promise<TradeTripCommitResponse & { trip: DeliveryTripResponse }> {
  const answered = await response
  expectStatus(answered, 200)
  const body = answered.json<TradeTripCommitResponse>()
  const { trip } = body
  if (trip.destination !== 'cycler') {
    throw new Error(`expected a delivery trip, got one to ${trip.destination}`)
  }
  return { ...body, trip }
}

async function refused(response: Promise<LightMyRequestResponse>, status: number, code: string) {
  const answered = await response
  expectStatus(answered, status)
  const body = answered.json<{ error: string; details?: Record<string, unknown>[] }>()
  expect(body.error).toBe(code)
  return body
}

async function contractsOf(world: World, trader: TestTrader, week?: string) {
  const response = await readContracts(world, trader, week)
  expectStatus(response, 200)
  return response.json<ContractsResponse>()
}

/** The meeting the domain computes for a departure from a station at an instant. */
function meetingAt(station: Point, at: number, week: ContractWeek = WEEK): CyclerMeeting {
  const result = meetCycler(EXAMPLE_CYCLER_PATH, week, station, FREIGHTER_SPEED, at)
  if (!result.ok) {
    throw new Error(`expected a meeting at ${new Date(at).toISOString()}`)
  }
  return result.meeting
}

/** Every row a delivery can change, to compare two states. */
async function snapshotDeliveryRows() {
  return {
    contracts: await db.select().from(contracts).orderBy(contracts.id),
    contributions: await db
      .select()
      .from(contractContributions)
      .orderBy(contractContributions.contractId, contractContributions.playerId),
    trips: await db.select({ id: tradeTrips.id }).from(tradeTrips).orderBy(tradeTrips.id),
    lines: await db.select().from(tradeTripLines).orderBy(tradeTripLines.tripId),
    inventory: (
      await pool.query('select * from station_inventory order by station_id, resource_key')
    ).rows,
    ledger: (await pool.query('select count(*)::int as entries from ledger_entries')).rows,
  }
}

async function walletOf(world: World, trader: TestTrader): Promise<WalletResponse> {
  const response = await world.app.inject({
    method: 'GET',
    url: '/v1/wallet',
    headers: { cookie: trader.cookie },
  })
  expectStatus(response, 200)
  return response.json<WalletResponse>()
}

async function inventoryOf(stationId: string, resource: string): Promise<number> {
  const result = await pool.query<{ amount: string }>(
    'select amount::text from station_inventory where station_id = $1 and resource_key = $2',
    [stationId, resource],
  )
  return Number(result.rows[0]?.amount ?? 0)
}

describe.runIf(runDbTests)('contract routes', () => {
  describe('delivery commit', () => {
    it('commits a delivery trip: the goods leave for good, the progress counts at once, the reward waits in transit', async () => {
      const world = await startWorld()
      const trader = await joinDeliverer(world)
      const before = await walletOf(world, trader)
      const meeting = meetingAt(trader.position, WEDNESDAY_NOON)

      const body = await delivered(
        commitDelivery(world, trader, [deliver(world.contracts.marsContractId, 10)]),
      )

      expect(body.trip).toEqual({
        id: expect.any(String) as string,
        destination: 'cycler',
        contract_week_id: world.contracts.contractWeekId,
        phase: 'outbound',
        launched_at: new Date(WEDNESDAY_NOON).toISOString(),
        arrive_at: new Date(meeting.arriveAt).toISOString(),
        return_at: new Date(meeting.returnAt).toISOString(),
        meeting_point: meeting.meetingPoint,
        transit_credits: 30_000,
        lines: [
          {
            side: 'deliver',
            contract_id: world.contracts.marsContractId,
            resource_id: 'station_parts',
            quantity: 10,
            total_credits: 30_000,
          },
        ],
      })
      expect(body.wallet).toEqual({
        balance_credits: before.balance_credits,
        in_transit_credits: 30_000,
      })
      const [row] = await db.select().from(tradeTrips).where(eq(tradeTrips.id, body.trip.id))
      expect(row).toMatchObject({
        hubId: null,
        contractWeekId: world.contracts.contractWeekId,
        meetX: meeting.meetingPoint.x,
        meetY: meeting.meetingPoint.y,
        arriveAt: new Date(meeting.arriveAt),
        returnAt: new Date(meeting.returnAt),
      })
      expect(await inventoryOf(trader.stationId, 'station_parts')).toBe(990)
      const [contract] = await db
        .select()
        .from(contracts)
        .where(eq(contracts.id, world.contracts.marsContractId))
      expect(contract).toMatchObject({ committedUnits: 10, filledAt: null })
      expect(
        await db
          .select({
            units: contractContributions.units,
            reachedAt: contractContributions.reachedAt,
          })
          .from(contractContributions),
      ).toEqual([{ units: 10, reachedAt: new Date(WEDNESDAY_NOON) }])
      const journal = await pool.query<{ event_type: string }>(
        `select event_type from player_journal_entries where event_type like 'station.contract.%'`,
      )
      expect(journal.rows).toEqual([{ event_type: 'station.contract.delivery.committed.v1' }])

      // The reward is in the wallet on the first read after the meeting, and not before.
      world.clock.set(new Date(meeting.arriveAt - 1))
      expect((await walletOf(world, trader)).in_transit_credits).toBe(30_000)
      world.clock.set(new Date(meeting.arriveAt))
      expect(await walletOf(world, trader)).toEqual({
        balance_credits: before.balance_credits + 30_000,
        in_transit_credits: 0,
      })
    })

    it('delivers to a contract of each issuer in one trip, paid from both contract accounts in one ledger transaction', async () => {
      const world = await startWorld()
      const trader = await joinDeliverer(world)

      const body = await delivered(
        commitDelivery(world, trader, [
          deliver(world.contracts.marsContractId, 10),
          deliver(world.contracts.moonContractId, 5),
        ]),
      )

      expect(body.trip.transit_credits).toBe(42_000)
      const rewards = await pool.query<{ transaction_id: string; hub: string; amount: string }>(
        `select e.transaction_id, a.hub_id as hub, e.amount::text
         from ledger_entries e join accounts a on a.id = e.account_id
         where e.kind = 'contract_reward' and a.kind = 'contract' order by a.hub_id`,
      )
      expect(rewards.rows.map(({ hub, amount }) => [hub, amount])).toEqual([
        ['ares_depot', '-30000'],
        ['tranquility_relay', '-12000'],
      ])
      expect(new Set(rewards.rows.map((row) => row.transaction_id)).size).toBe(1)
    })

    it('answers a replayed idempotency key with the first trip: one trip, one contribution', async () => {
      const world = await startWorld()
      const trader = await joinDeliverer(world)
      const lines = [deliver(world.contracts.marsContractId, 10)]

      const first = await delivered(commitDelivery(world, trader, lines, { key: 'delivery-key' }))
      const again = await delivered(commitDelivery(world, trader, lines, { key: 'delivery-key' }))

      expect(again).toEqual(first)
      expect(await db.select({ id: tradeTrips.id }).from(tradeTrips)).toHaveLength(1)
      expect(
        await db.select({ units: contractContributions.units }).from(contractContributions),
      ).toEqual([{ units: 10 }])
      await refused(
        commitDelivery(world, trader, [deliver(world.contracts.marsContractId, 11)], {
          key: 'delivery-key',
        }),
        422,
        'idempotency_key_reused',
      )
    })

    it('counts a delivery trip as a freighter away, and lists it with the trips', async () => {
      const world = await startWorld()
      const trader = await joinDeliverer(world)
      const freighters = maxActiveFreighters(testGameConfig.tradeDock, GATE)

      const trips: DeliveryTripResponse[] = []
      for (let index = 0; index < freighters; index += 1) {
        trips.push(
          (
            await delivered(
              commitDelivery(world, trader, [deliver(world.contracts.marsContractId, 1)]),
            )
          ).trip,
        )
      }
      await refused(
        commitDelivery(world, trader, [deliver(world.contracts.marsContractId, 1)]),
        409,
        'no_free_freighter',
      )
      const listed = await world.app.inject({
        method: 'GET',
        url: '/v1/trade/trips',
        headers: { cookie: trader.cookie },
      })
      expectStatus(listed, 200)
      expect(
        listed
          .json<TradeTripsResponse>()
          .trips.map((trip) => trip.id)
          .sort(),
      ).toEqual(trips.map((trip) => trip.id).sort())
    })
  })

  describe('refusals', () => {
    it('refuses a contract that does not exist, or that belongs to another week than the first line', async () => {
      const world = await startWorld()
      const trader = await joinDeliverer(world)
      const otherWeekId = await insertWeekRow(weekAfter(WEEK, -1))
      const otherContractId = await insertContractRow({
        contractWeekId: otherWeekId,
        rewardPerUnit: 3_000,
        demandUnits: 800,
      })
      const before = await snapshotDeliveryRows()

      await refused(
        commitDelivery(world, trader, [deliver('00000000-0000-4000-8000-0000000000ff', 1)]),
        404,
        'contract_not_found',
      )
      await refused(
        commitDelivery(world, trader, [
          deliver(world.contracts.moonContractId, 1),
          deliver(otherContractId, 1),
        ]),
        404,
        'contract_not_found',
      )
      await refused(
        quoteDelivery(world, trader, [
          { contract_id: '00000000-0000-4000-8000-0000000000ff', quantity: 1 },
        ]),
        404,
        'contract_not_found',
      )
      expect(await snapshotDeliveryRows()).toEqual(before)
    })

    it('refuses a trip that mixes a sale line and a delivery line, whatever its destination, and changes no row', async () => {
      const world = await startWorld()
      const trader = await joinDeliverer(world)
      const sale = {
        resource_id: 'metal_plates',
        side: 'sale',
        quantity: 10,
        limit_total_credits: 0,
      } as const
      const before = await snapshotDeliveryRows()

      await refused(
        commitDelivery(world, trader, [sale, deliver(world.contracts.marsContractId, 1)]),
        409,
        'trip_mixed_destination',
      )
      await refused(
        world.app.inject({
          method: 'POST',
          url: '/v1/trade/trips',
          headers: { cookie: trader.cookie },
          payload: { hub_id: HUB_ID, lines: [sale, deliver(world.contracts.marsContractId, 1)] },
        }),
        409,
        'trip_mixed_destination',
      )
      expect(await snapshotDeliveryRows()).toEqual(before)
    })

    it('refuses two lines whose contracts ask for the same resource with invalid_payload, and changes no row', async () => {
      const world = await startWorld()
      const trader = await joinDeliverer(world)
      // A Moon template for station parts, beside the Mars one: possible when both issuers list it.
      const moonPartsId = await insertContractRow({
        contractWeekId: world.contracts.contractWeekId,
        template: { ...templateOf('tranquility_relay'), resourceId: 'station_parts' },
        rewardPerUnit: 2_500,
        demandUnits: 800,
      })
      const before = await snapshotDeliveryRows()
      const lines = [deliver(world.contracts.marsContractId, 1), deliver(moonPartsId, 1)]

      const commit = await refused(commitDelivery(world, trader, lines), 400, 'invalid_payload')
      expect(commit.details?.[0]?.path).toEqual(['lines', 1, 'contract_id'])
      await refused(
        quoteDelivery(
          world,
          trader,
          lines.map(({ contract_id, quantity }) => ({ contract_id, quantity })),
        ),
        400,
        'invalid_payload',
      )
      expect(await snapshotDeliveryRows()).toEqual(before)
    })

    it('refuses more goods than the station holds or one freighter carries', async () => {
      const world = await startWorld()
      const trader = await joinDeliverer(world, { units: CARGO_UNITS })

      await refused(
        commitDelivery(world, trader, [deliver(world.contracts.marsContractId, CARGO_UNITS + 1)]),
        409,
        'cargo_capacity_exceeded',
      )
      await refused(
        commitDelivery(world, trader, [
          deliver(world.contracts.marsContractId, CARGO_UNITS / 2),
          deliver(world.contracts.moonContractId, CARGO_UNITS / 2 + 1),
        ]),
        409,
        'cargo_capacity_exceeded',
      )
      await pool.query(
        `update station_inventory set amount = 3 where station_id = $1 and resource_key = 'station_parts'`,
        [trader.stationId],
      )
      await refused(
        commitDelivery(world, trader, [deliver(world.contracts.marsContractId, 4)]),
        409,
        'insufficient_inventory',
      )
    })
  })

  describe('the cycler', () => {
    it('stores the times and the meeting point of meetCycler for the commit time, as the quote gave them', async () => {
      const world = await startWorld()
      const trader = await joinDeliverer(world)
      const lines = [deliver(world.contracts.marsContractId, 10)]

      const quoteResponse = await quoteDelivery(world, trader, [
        { contract_id: world.contracts.marsContractId, quantity: 10 },
      ])
      expectStatus(quoteResponse, 200)
      const quote = quoteResponse.json<DeliveryQuoteResponse>()
      const body = await delivered(commitDelivery(world, trader, lines))
      const meeting = meetingAt(trader.position, WEDNESDAY_NOON)

      expect(quote).toEqual({
        contract_week_id: world.contracts.contractWeekId,
        lines: [
          {
            contract_id: world.contracts.marsContractId,
            resource_id: 'station_parts',
            quantity: 10,
            reward_per_unit_credits: 3_000,
            reward_credits: 30_000,
            max_quantity: 800,
          },
        ],
        reward_credits: 30_000,
        departs_at: new Date(WEDNESDAY_NOON).toISOString(),
        arrive_at: new Date(meeting.arriveAt).toISOString(),
        meeting_point: meeting.meetingPoint,
        return_at: new Date(meeting.returnAt).toISOString(),
      })
      expect(body.trip).toMatchObject({
        arrive_at: quote.arrive_at,
        return_at: quote.return_at,
        meeting_point: quote.meeting_point,
      })
    })

    it('serves the station facts from which a client computes the times of the quote route at the same clock time', async () => {
      const world = await startWorld()
      const trader = await joinDeliverer(world)
      const contractsBody = await contractsOf(world, trader)
      const station = contractsBody.station
      if (station === null) {
        throw new Error('expected the station facts of the current week')
      }

      const quoteResponse = await quoteDelivery(world, trader, [
        { contract_id: world.contracts.marsContractId, quantity: 1 },
      ])
      expectStatus(quoteResponse, 200)
      const quote = quoteResponse.json<DeliveryQuoteResponse>()
      // What a client computes from the read alone, with the week's path and its own clock.
      const computed = meetCycler(
        contractsBody.week.cycler_path,
        {
          opensAt: Date.parse(contractsBody.week.opens_at),
          closesAt: Date.parse(contractsBody.week.closes_at),
        },
        station.position,
        station.freighter_speed_units_per_min,
        WEDNESDAY_NOON,
      )
      if (!computed.ok) {
        throw new Error('expected a meeting at the clock time')
      }

      expect(quote.arrive_at).toBe(new Date(computed.meeting.arriveAt).toISOString())
      expect(quote.return_at).toBe(new Date(computed.meeting.returnAt).toISOString())
      expect(quote.meeting_point).toEqual(computed.meeting.meetingPoint)
    })

    it('gives a station a shorter trip on the day the cycler passes it than on the first day', async () => {
      const world = await startWorld({ at: WEEK.opensAt })
      const trader = await joinDeliverer(world)
      const passing = closestApproach(EXAMPLE_CYCLER_PATH, WEEK, trader.position)

      const first = await delivered(
        commitDelivery(world, trader, [deliver(world.contracts.marsContractId, 1)]),
      )
      world.clock.set(new Date(passing))
      const near = await delivered(
        commitDelivery(world, trader, [deliver(world.contracts.marsContractId, 1)]),
      )

      const outbound = (trip: DeliveryTripResponse) =>
        Date.parse(trip.arrive_at) - Date.parse(trip.launched_at)
      expect(outbound(near.trip)).toBeLessThan(outbound(first.trip))
    })

    it("refuses a commit whose freighter would meet the cycler after closes_at with the station's last instant, and accepts one at that instant", async () => {
      const world = await startWorld()
      const trader = await joinDeliverer(world)
      const last = lastDeliveryInstant(EXAMPLE_CYCLER_PATH, WEEK, trader.position, FREIGHTER_SPEED)
      if (last === null) {
        throw new Error('the station must be in reach of the cycler this week')
      }
      const lines = [deliver(world.contracts.marsContractId, 1)]

      world.clock.set(new Date(last + 1))
      const before = await snapshotDeliveryRows()
      const tooLate = await refused(
        commitDelivery(world, trader, lines),
        409,
        'cycler_out_of_reach',
      )
      expect(tooLate.details).toEqual([
        {
          message: expect.any(String) as string,
          last_delivery_at: new Date(last).toISOString(),
          closes_at: new Date(WEEK.closesAt).toISOString(),
        },
      ])
      expect(await snapshotDeliveryRows()).toEqual(before)
      const quoteTooLate = await refused(
        quoteDelivery(world, trader, [
          { contract_id: world.contracts.marsContractId, quantity: 1 },
        ]),
        409,
        'cycler_out_of_reach',
      )
      expect(quoteTooLate.details).toEqual(tooLate.details)

      // One millisecond earlier, at the station's last instant, the same commit is accepted.
      world.clock.set(new Date(last))
      const body = await delivered(commitDelivery(world, trader, lines))
      expect(Date.parse(body.trip.arrive_at)).toBeLessThan(WEEK.closesAt)
      const contractsBody = await contractsOf(world, trader)
      expect(contractsBody.station?.last_delivery_at).toBe(new Date(last).toISOString())
    })
  })

  describe('the shared demand', () => {
    it('shows the progress to a second player as soon as the first has committed, long before the meeting', async () => {
      const world = await startWorld()
      const first = await joinDeliverer(world)
      const second = await joinDeliverer(world)

      const body = await delivered(
        commitDelivery(world, first, [deliver(world.contracts.marsContractId, 25)]),
      )

      expect(Date.parse(body.trip.arrive_at)).toBeGreaterThan(WEDNESDAY_NOON)
      const seen = await contractsOf(world, second)
      const mars = seen.contracts.find((contract) => contract.id === world.contracts.marsContractId)
      expect(mars).toMatchObject({ committed_units: 25, contribution: null, total_contributors: 1 })
      const quote = await quoteDelivery(world, second, [
        { contract_id: world.contracts.marsContractId, quantity: 1 },
      ])
      expect(quote.json<DeliveryQuoteResponse>().lines[0]?.max_quantity).toBe(800 - 25)
    })

    it('lets one of two players who commit for the last units at the same instant through, and refuses the other with the quantity left', async () => {
      const world = await startWorld({ demandUnits: 10 })
      const bea = await joinDeliverer(world)
      const cal = await joinDeliverer(world)
      const held = await holdCyclerLock(world.contracts.contractWeekId)

      const both = [
        commitDelivery(world, bea, [deliver(world.contracts.marsContractId, 8)]),
        commitDelivery(world, cal, [deliver(world.contracts.marsContractId, 8)]),
      ]
      await waitUntilBlockedBy(held.pid, 2)
      await held.commit()
      const [first, second] = await Promise.all(both)

      const answers = [first, second].map((response) => response.statusCode).sort()
      expect(answers).toEqual([200, 409])
      const loser = [first, second].find((response) => response.statusCode === 409)!
      expect(loser.json()).toEqual({
        error: 'contract_demand_limit',
        details: [
          {
            message: expect.any(String) as string,
            path: ['lines', 0],
            contract_id: world.contracts.marsContractId,
            quantity: 8,
            max_quantity: 2,
          },
        ],
      })
      expect(await db.select({ id: tradeTrips.id }).from(tradeTrips)).toHaveLength(1)
      expect(await db.select().from(contractContributions)).toHaveLength(1)
      expect(await db.select().from(tradeTripLines)).toHaveLength(1)
    })

    it('counts both of two deliveries to one contract at the same instant that fit, one after the other under the cycler lock', async () => {
      const world = await startWorld()
      const bea = await joinDeliverer(world)
      const cal = await joinDeliverer(world)
      const held = await holdCyclerLock(world.contracts.contractWeekId)

      const both = [
        commitDelivery(world, bea, [deliver(world.contracts.marsContractId, 8)]),
        commitDelivery(world, cal, [deliver(world.contracts.marsContractId, 5)]),
      ]
      await waitUntilBlockedBy(held.pid, 2)
      await held.commit()
      await Promise.all(both.map((response) => delivered(response)))

      const [contract] = await db
        .select({ committed: contracts.committedUnits, filledAt: contracts.filledAt })
        .from(contracts)
        .where(eq(contracts.id, world.contracts.marsContractId))
      expect(contract).toEqual({ committed: 13, filledAt: null })
      const contributions = await db
        .select({ playerId: contractContributions.playerId, units: contractContributions.units })
        .from(contractContributions)
      expect(contributions).toHaveLength(2)
      expect(new Map(contributions.map((row) => [row.playerId, row.units]))).toEqual(
        new Map([
          [bea.playerId, 8],
          [cal.playerId, 5],
        ]),
      )
      expect(await db.select().from(tradeTripLines)).toHaveLength(2)
    })

    it('lets one player deliver the whole demand in several trips, writes filled_at once, and keeps it through later refusals', async () => {
      const world = await startWorld({ demandUnits: 30 })
      const trader = await joinDeliverer(world)
      const lines = [deliver(world.contracts.marsContractId, 10)]

      let fillTime = 0
      for (let trip = 0; trip < 3; trip += 1) {
        const body = await delivered(commitDelivery(world, trader, lines))
        fillTime = Date.parse(body.trip.launched_at)
        world.clock.set(new Date(Date.parse(body.trip.return_at)))
      }
      const filled = async () =>
        (
          await db
            .select({ committed: contracts.committedUnits, filledAt: contracts.filledAt })
            .from(contracts)
            .where(eq(contracts.id, world.contracts.marsContractId))
        )[0]
      const afterFill = await filled()
      expect(afterFill?.committed).toBe(30)
      expect(afterFill?.filledAt?.getTime()).toBe(fillTime)
      expect(fillTime).toBeGreaterThan(WEDNESDAY_NOON)

      const refusal = await refused(
        commitDelivery(world, trader, lines),
        409,
        'contract_demand_limit',
      )
      expect(refusal.details?.[0]).toMatchObject({ quantity: 10, max_quantity: 0 })
      expect(await filled()).toEqual(afterFill)
      const [contribution] = await db.select().from(contractContributions)
      expect(contribution?.units).toBe(30)
    })
  })

  describe('the Trade Dock gate', () => {
    it('lets a station below the gate read the contracts, refuses its delivery, and accepts it after the upgrade', async () => {
      const world = await startWorld()
      const trader = await joinDeliverer(world, { tradeDockLevel: GATE - 1 })
      const lines = [deliver(world.contracts.marsContractId, 1)]

      const read = await contractsOf(world, trader)
      expect(read.delivery_gate).toEqual({
        min_trade_dock_level: GATE,
        trade_dock_level: GATE - 1,
        station_may_deliver: false,
      })
      expect(read.contracts).toHaveLength(2)
      await refused(commitDelivery(world, trader, lines), 409, 'contract_locked')
      await refused(
        quoteDelivery(world, trader, [
          { contract_id: world.contracts.marsContractId, quantity: 1 },
        ]),
        409,
        'contract_locked',
      )

      // The upgrade to the gate has finished.
      await db
        .update(stationBuildings)
        .set({ level: GATE })
        .where(eq(stationBuildings.slotIndex, TEST_TRADE_DOCK_SLOT))
      await delivered(commitDelivery(world, trader, lines))
      expect((await contractsOf(world, trader)).delivery_gate.station_may_deliver).toBe(true)
    })
  })

  describe('the week boundary', () => {
    it('meets the cycler and pays before closes_at, also when the return leg ends in the next week', async () => {
      const world = await startWorld()
      const trader = await joinDeliverer(world)
      const last = lastDeliveryInstant(EXAMPLE_CYCLER_PATH, WEEK, trader.position, FREIGHTER_SPEED)!
      world.clock.set(new Date(last))
      const before = await walletOf(world, trader)

      const body = await delivered(
        commitDelivery(world, trader, [deliver(world.contracts.marsContractId, 2)]),
      )

      expect(Date.parse(body.trip.arrive_at)).toBeLessThan(WEEK.closesAt)
      expect(Date.parse(body.trip.return_at)).toBeGreaterThanOrEqual(WEEK.closesAt)
      world.clock.set(new Date(body.trip.arrive_at))
      expect((await walletOf(world, trader)).balance_credits).toBe(before.balance_credits + 6_000)
    })

    it('refuses a commit at closes_at, and one before closes_at that runs after the next week was created, and leaves the closed contract unchanged', async () => {
      const world = await startWorld()
      const trader = await joinDeliverer(world)
      await delivered(commitDelivery(world, trader, [deliver(world.contracts.marsContractId, 5)]))
      const lines = [deliver(world.contracts.marsContractId, 1)]

      world.clock.set(new Date(WEEK.closesAt))
      const closedRows = await snapshotDeliveryRows()
      const closedBoard = await readLeaderboard(world, trader, world.contracts.marsContractId)
      await refused(commitDelivery(world, trader, lines), 409, 'contract_closed')

      // A commit whose time is inside the week, but that runs after the next week was created.
      world.clock.set(new Date(WEDNESDAY_NOON + 2 * HOUR_MS))
      await insertWeekRow(weekAfter(WEEK, 1))
      await refused(commitDelivery(world, trader, lines), 409, 'contract_closed')
      await refused(
        quoteDelivery(world, trader, [
          { contract_id: world.contracts.marsContractId, quantity: 1 },
        ]),
        409,
        'contract_closed',
      )

      const after = await snapshotDeliveryRows()
      expect(after.contracts).toEqual(closedRows.contracts)
      expect(after.contributions).toEqual(closedRows.contributions)
      expect((await readLeaderboard(world, trader, world.contracts.marsContractId)).json()).toEqual(
        closedBoard.json(),
      )
    })
  })

  describe('locks', () => {
    it('changes no hub stock, waits for no hub lock, and destroys the goods delivered', async () => {
      const world = await startWorld()
      const trader = await joinDeliverer(world)
      const stocks = await db.select().from(hubCommodities).orderBy(hubCommodities.hubId)
      const heldHubs = await Promise.all(
        testGameConfig.catalog.config.hubs.hubs.map((hub) => holdHubLock(hub.id)),
      )

      try {
        await delivered(
          commitDelivery(world, trader, [
            deliver(world.contracts.marsContractId, 10),
            deliver(world.contracts.moonContractId, 5),
          ]),
        )
      } finally {
        await Promise.all(heldHubs.map((held) => held.commit()))
      }

      expect(await db.select().from(hubCommodities).orderBy(hubCommodities.hubId)).toEqual(stocks)
      const held = await pool.query<{ total: string }>(
        `select coalesce(sum(amount), 0)::text as total from station_inventory
         where resource_key in ('station_parts', 'rig_kits')`,
      )
      expect(Number(held.rows[0]?.total)).toBe(2 * 1_000 - 15)
    })

    it('lets a hub trade and a delivery committed at the same instant run without waiting for each other', async () => {
      const world = await startWorld()
      const trader = await joinDeliverer(world)
      const seller = await joinDeliverer(world)
      // A delivery holds the cycler lock; a trade at a hub does not wait for it.
      const heldCycler = await holdCyclerLock(world.contracts.contractWeekId)
      try {
        const trade = await world.app.inject({
          method: 'POST',
          url: '/v1/trade/trips',
          headers: { cookie: seller.cookie },
          payload: {
            hub_id: HUB_ID,
            lines: [
              { resource_id: 'metal_plates', side: 'sale', quantity: 10, limit_total_credits: 0 },
            ],
          },
        })
        expectStatus(trade, 200)
      } finally {
        await heldCycler.commit()
      }
      // A trade holds the hub lock; a delivery does not wait for it.
      const heldHub = await holdHubLock(HUB_ID)
      try {
        await delivered(commitDelivery(world, trader, [deliver(world.contracts.marsContractId, 1)]))
      } finally {
        await heldHub.commit()
      }
    })
  })

  describe('lock order', () => {
    it('takes the station lock, then the cycler lock, then the contract account (ADR-0003, section 5)', async () => {
      const world = await startWorld()
      const trader = await joinDeliverer(world)
      // Another transaction posts to the issuer's contract account and holds its row.
      const heldAccount = await beginHeldTransaction()
      let commit: Promise<LightMyRequestResponse> | undefined
      try {
        await heldAccount.query(
          `select id from accounts where kind = 'contract' and hub_id = $1 for no key update`,
          [HUB_ID],
        )
        commit = commitDelivery(world, trader, [deliver(world.contracts.marsContractId, 1)])
        await waitUntilBlockedBy(heldAccount.pid)

        // The commit waits for the account, its last lock, and holds the two before it.
        for (const [table, id] of [
          ['stations', trader.stationId],
          ['contract_weeks', world.contracts.contractWeekId],
        ] as const) {
          await expect(
            pool.query(`select id from ${table} where id = $1 for no key update nowait`, [id]),
            table,
          ).rejects.toMatchObject({ code: '55P03' })
        }
        // It has written no progress yet that another transaction could see.
        const [contract] = await db
          .select({ committed: contracts.committedUnits })
          .from(contracts)
          .where(eq(contracts.id, world.contracts.marsContractId))
        expect(contract?.committed).toBe(0)
      } finally {
        await heldAccount.commit()
      }
      await delivered(commit)
    })
  })

  describe('reads', () => {
    it('gives the current week with its path, the station facts and each contract with its predecessor', async () => {
      const world = await startWorld()
      const trader = await joinDeliverer(world)
      const previousWeekId = await insertWeekRow(weekAfter(WEEK, -1))
      await insertContractRow({
        contractWeekId: previousWeekId,
        template: templateOf('ares_depot'),
        rewardPerUnit: 2_400,
        demandUnits: 1_000,
      })
      await delivered(commitDelivery(world, trader, [deliver(world.contracts.marsContractId, 7)]))

      const body = await contractsOf(world, trader)

      expect(body.week).toEqual({
        id: world.contracts.contractWeekId,
        opens_at: new Date(WEEK.opensAt).toISOString(),
        closes_at: new Date(WEEK.closesAt).toISOString(),
        current: true,
        cycler_path: EXAMPLE_CYCLER_PATH,
      })
      expect(body.station).toEqual({
        position: trader.position,
        freighter_speed_units_per_min: FREIGHTER_SPEED,
        last_delivery_at: new Date(
          lastDeliveryInstant(EXAMPLE_CYCLER_PATH, WEEK, trader.position, FREIGHTER_SPEED)!,
        ).toISOString(),
        closest_approach_at: new Date(
          closestApproach(EXAMPLE_CYCLER_PATH, WEEK, trader.position),
        ).toISOString(),
      })
      expect(body.contracts.map((contract) => contract.hub_id)).toEqual([
        'ares_depot',
        'tranquility_relay',
      ])
      expect(body.contracts[0]).toEqual({
        id: world.contracts.marsContractId,
        hub_id: 'ares_depot',
        resource_id: 'station_parts',
        reward_per_unit_credits: 3_000,
        demand_units: 800,
        committed_units: 7,
        filled_at: null,
        budget_credits: 2_400_000,
        contribution: { rank: 1, units: 7, reached_at: new Date(WEDNESDAY_NOON).toISOString() },
        total_contributors: 1,
        leaderboard_top: [
          {
            rank: 1,
            player_id: trader.playerId,
            display_name: expect.any(String) as string,
            units: 7,
            reached_at: new Date(WEDNESDAY_NOON).toISOString(),
            is_own: true,
          },
        ],
        previous: { reward_per_unit_credits: 2_400, demand_units: 1_000 },
      })
      expect(body.contracts[1]?.previous).toBeNull()
    })

    it('reads a past week without the station facts or the predecessors, and refuses a later week or a week without a row', async () => {
      const world = await startWorld()
      const trader = await joinDeliverer(world)
      world.clock.set(new Date(weekAfter(WEEK, 1).opensAt + HOUR_MS))
      await insertWeekRow(weekAfter(WEEK, 1))

      const past = await contractsOf(world, trader, '2027-01-06')
      expect(past.week).toMatchObject({ id: world.contracts.contractWeekId, current: false })
      expect(past.station).toBeNull()
      expect(past.contracts.every((contract) => contract.previous === null)).toBe(true)

      await refused(readContracts(world, trader, '2027-01-18'), 404, 'contract_week_not_found')
      await refused(readContracts(world, trader, '2026-12-30'), 404, 'contract_week_not_found')
      await refused(readContracts(world, trader, '2027-02-30'), 400, 'invalid_payload')
    })

    it('creates the cycler and the contracts of a new week on its first read, with the worker stopped, from the week before', async () => {
      const world = await startWorld()
      const trader = await joinDeliverer(world)
      await delivered(commitDelivery(world, trader, [deliver(world.contracts.marsContractId, 8)]))
      const next = weekAfter(WEEK, 1)
      world.clock.set(new Date(next.opensAt + 2 * 24 * HOUR_MS))
      expect(
        await db
          .select()
          .from(contractWeeks)
          .where(eq(contractWeeks.opensAt, new Date(next.opensAt))),
      ).toEqual([])

      const body = await contractsOf(world, trader)

      const rules = testContractRules
      expect(body.week.opens_at).toBe(new Date(next.opensAt).toISOString())
      const drawn = cyclerPath(rules.cyclerSeed, next, rules.worldBounds, rules.edgeMarginPermille)
      expect(body.week.cycler_path).toEqual({ entry: drawn.entry, exit: drawn.exit })
      expect(body.contracts).toHaveLength(rules.templates.length)
      const mars = body.contracts.find((contract) => contract.hub_id === 'ares_depot')
      // A partly filled contract is followed by a better paid one (ADR-0011, section 5).
      expect(mars?.previous).toEqual({ reward_per_unit_credits: 3_000, demand_units: 800 })
      expect(mars?.reward_per_unit_credits).toBeGreaterThan(3_000)
      // ... one weekly step up (a partly filled contract asks far more than the step), and then
      // within the template's price range (0.5 to 2 times the base value). The fixture's 3 000
      // credits lie below the floor of the balancing pass's range (P7-12), so the floor wins.
      const { priceRange, controller } = templateOf('ares_depot')
      const stepHigh = Math.floor((3_000 * controller.maxStepPermille) / 1000)
      expect(priceRange).toEqual({ minCredits: 4_500, maxCredits: 18_000 })
      expect(stepHigh).toBe(3_750)
      expect(mars?.reward_per_unit_credits).toBe(
        Math.min(priceRange.maxCredits, Math.max(priceRange.minCredits, stepHigh)),
      )
      expect(mars?.committed_units).toBe(0)
    })
  })

  describe('leaderboard', () => {
    it('ranks equal units by the earlier reached_at, and pages with a cursor', async () => {
      const world = await startWorld()
      const early = await joinDeliverer(world)
      const late = await joinDeliverer(world)
      const big = await joinDeliverer(world)
      const contractId = world.contracts.marsContractId

      await delivered(commitDelivery(world, late, [deliver(contractId, 1)]))
      world.clock.advance(HOUR_MS)
      await delivered(commitDelivery(world, early, [deliver(contractId, 1)]))
      world.clock.advance(HOUR_MS)
      // `late` delivers again: its contribution reaches 5 units, later than `big`'s 5.
      await delivered(commitDelivery(world, big, [deliver(contractId, 5)]))
      world.clock.advance(HOUR_MS)
      await delivered(commitDelivery(world, late, [deliver(contractId, 4)]))
      world.clock.advance(HOUR_MS)
      await delivered(commitDelivery(world, early, [deliver(contractId, 1)]))

      const response = await readLeaderboard(world, early, contractId)
      expectStatus(response, 200)
      const board = response.json<ContractLeaderboardResponse>()
      expect(
        board.entries.map((entry) => [entry.rank, entry.player_id, entry.units, entry.is_own]),
      ).toEqual([
        [1, big.playerId, 5, false],
        [2, late.playerId, 5, false],
        // `early` reads the board: only its row is marked.
        [3, early.playerId, 2, true],
      ])
      expect(board).toMatchObject({
        contract_id: contractId,
        total_contributors: 3,
        next_cursor: null,
      })
      const mine = (await contractsOf(world, late)).contracts.find(
        (contract) => contract.id === contractId,
      )
      expect(mine?.contribution?.rank).toBe(2)
      expect(mine?.leaderboard_top.map((entry) => entry.is_own)).toEqual([false, true, false])
    })

    it('pages a long board and refuses a cursor it did not make', async () => {
      const world = await startWorld()
      const trader = await joinDeliverer(world)
      const contractId = world.contracts.marsContractId
      // 55 contributors of 1 unit each, one second apart, inserted as their commits would have.
      await pool.query(
        `with new_players as (
           insert into players (display_name) select 'Board ' || n from generate_series(1, 55) n
           returning id, display_name
         )
         insert into contract_contributions (contract_id, player_id, units, reached_at)
         select $1, id, 1, $2::timestamptz + (substr(display_name, 7)::int * interval '1 second')
         from new_players`,
        [contractId, new Date(WEDNESDAY_NOON)],
      )
      await db.update(contracts).set({ committedUnits: 55 }).where(eq(contracts.id, contractId))

      const first = (
        await readLeaderboard(world, trader, contractId)
      ).json<ContractLeaderboardResponse>()
      expect(first.entries).toHaveLength(50)
      expect(first.next_cursor).not.toBeNull()
      const second = (
        await readLeaderboard(world, trader, contractId, first.next_cursor!)
      ).json<ContractLeaderboardResponse>()
      expect(second.entries.map((entry) => entry.rank)).toEqual([51, 52, 53, 54, 55])
      expect(second.entries[0]?.display_name).toBe('Board 51')
      expect(second.next_cursor).toBeNull()

      await refused(
        readLeaderboard(world, trader, contractId, 'not-a-cursor'),
        400,
        'invalid_payload',
      )
      await refused(
        readLeaderboard(world, trader, '00000000-0000-4000-8000-0000000000ff'),
        404,
        'contract_not_found',
      )
      expect(
        (await db.execute(sql`select count(*)::int as n from contract_contributions`)).rows[0],
      ).toEqual({ n: 55 })
    })
  })
})
