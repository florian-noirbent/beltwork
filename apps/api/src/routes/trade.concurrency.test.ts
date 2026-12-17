import type { ContractsResponse } from '@beltwork/contracts'
import {
  lastDeliveryInstant,
  quoteSale,
  seededRandom01,
  simulateStation,
  sizeContract,
  type Random01,
  type StationState,
} from '@beltwork/domain'
import fc from 'fast-check'
import type { FastifyInstance, LightMyRequestResponse } from 'fastify'
import { describe, expect, it } from 'vitest'
import type { ContractTemplateRules } from '../application/contract/contract-rules.js'
import { toStationJournalRecord } from '../application/station-journal-records.js'
import { createStationPorts } from '../app-services.js'
import { db, pool } from '../db/client.js'
import { bootstrapContractWeeks } from '../services/contract.service.js'
import {
  contractOf,
  configPathOf,
  ensureTestWeek,
  insertDailyPlayers,
  templateOf,
  testContractRules,
  weekAfter,
  weekIdOf,
} from '../test/contractFixtures.js'
import { DELIVERY_TEST_WEEK, insertDeliveryContracts } from '../test/deliveryTripFixtures.js'
import { runDueEvents } from '../test/dueEvents.js'
import { bootstrapTestHubs, hubsConfigWith, testHubsConfig } from '../test/hubFixtures.js'
import {
  contractViolations,
  eventViolations,
  expectNoViolations,
  hubViolations,
  ledgerViolations,
  netWorthViolations,
  trackedUnits,
  tripViolations,
  type ExpectedContractTerms,
} from '../test/invariants.js'
import { insertMiningAsteroid, recordScan } from '../test/miningFixtures.js'
import { holdCyclerLock, holdHubLock, releaseOnceBlocked } from '../test/rowLocks.js'
import { insertBuilding, TEST_REACTOR_SLOT } from '../test/stationFixtures.js'
import { createTestClock, type TestClock } from '../test/testClock.js'
import { clearTestDatabase } from '../test/testDatabase.js'
import { testGameConfig } from '../test/testGameConfig.js'
import {
  commitDelivery,
  commitTrade,
  committed,
  deliver,
  delivered,
  expectStatus,
  purchase,
  quoteTrade,
  sale,
  type TradeLineBody,
} from '../test/tradeRequests.js'
import { buildTestServerWithServices } from '../test/testServer.js'
import { joinTrader, type TestTrader } from '../test/tradeTripFixtures.js'
import type { AppServices } from '../types/api.js'

/**
 * The concurrency and invariant suite of roadmap item P6-09: trade trips to the hubs and delivery
 * trips to the Aldrin Cycler, committed by parallel clients through the routes against real
 * Postgres, with the injected clock. After each run it checks the invariants of roadmap section
 * 3.2 from the stored rows (`test/invariants.ts`): the ledger, the hub stocks replayed from their
 * history, the contracts, the delivery trips, the domain events and the conservation of goods.
 *
 * The random run draws every operation from a seeded source. The seed is in the message of any
 * failure; `BELTWORK_INVARIANT_SEED=<seed>` draws the same operations again. The order in which
 * Postgres grants the locks between parallel requests is not part of the seed, so a rerun repeats
 * the operations and not always their interleaving.
 *
 * The other concurrency tests stay beside the feature they test: the idempotency key and the
 * freighter of one station (`trade.routes.test.ts`), deliveries that both fit and the lock order
 * of a delivery (`contract.routes.test.ts`), the week creation behind a held delivery
 * (`services/contract-week-open.test.ts`), and the lock order of the ledger
 * (`infra/ledger.test.ts`).
 */

const runDbTests = process.env.RUN_DB_TESTS === '1'
const HOUR_MS = 3_600_000
const MINUTE_MS = 60_000
const DAY_MS = 24 * HOUR_MS
const GATE = testGameConfig.catalog.config.contracts.min_trade_dock_level
const FREIGHTER_SPEED = testGameConfig.tradeDock.freighter.moveSpeedUnitsPerMin
const MARS = templateOf('ares_depot')
const MOON = templateOf('tranquility_relay')

/** The first week of every world here, and the week its contracts are followed by. */
const WEEK = DELIVERY_TEST_WEEK
const NEXT_WEEK = weekAfter(WEEK, 1)

type World = {
  readonly app: FastifyInstance
  readonly services: AppServices
  readonly clock: TestClock
}

/** The ids of the contracts of {@link WEEK} and the terms they were created with. */
type FirstWeek = {
  readonly contractWeekId: string
  readonly marsContractId: string
  readonly moonContractId: string
  readonly terms: ReadonlyMap<string, ExpectedContractTerms>
}

/**
 * A server whose agent does not run, with the hubs bootstrapped and its clock at `at`.
 *
 * @param at The clock's start.
 * @returns The world.
 */
async function startWorld(at: number): Promise<World> {
  await clearTestDatabase()
  await bootstrapTestHubs()
  const clock = createTestClock(new Date(at))
  const { app, services } = buildTestServerWithServices({
    checkReadiness: () => Promise.resolve(),
    clock,
  })
  return { app, services, clock }
}

/**
 * Creates {@link WEEK} on the config's path with one contract per issuer at its template's seed
 * price, each for `demandUnits`, then the rest of the contract step of the world bootstrap: the
 * contract accounts and the event that opens the next week at `closes_at`.
 *
 * @param world The world.
 * @param demandUnits The demand of each contract.
 * @returns The week and the terms of its contracts.
 */
async function openFirstWeek(world: World, demandUnits: number): Promise<FirstWeek> {
  const rewards = {
    mars: MARS.controller.seedPriceCredits,
    moon: MOON.controller.seedPriceCredits,
  }
  const rows = await insertDeliveryContracts(WEEK, {
    path: configPathOf(WEEK),
    demandUnits,
    rewards,
  })
  await bootstrapContractWeeks(world.services)
  const termsOf = (rewardPerUnit: number): ExpectedContractTerms => ({
    rewardPerUnit,
    demandUnits,
    budgetCredits: rewardPerUnit * demandUnits,
    activePlayerDays: 7,
  })
  return {
    ...rows,
    terms: new Map([
      [rows.marsContractId, termsOf(rewards.mars)],
      [rows.moonContractId, termsOf(rewards.moon)],
    ]),
  }
}

/** Goods that every hub buys from at least one trader, and that the contracts ask for. */
const TRADER_INVENTORY: Readonly<Record<string, number>> = {
  water: 3_000,
  metals: 3_000,
  carbon_materials: 3_000,
  conductors: 1_500,
  metal_plates: 1_500,
  wire_spools: 800,
  polymer_parts: 1_000,
  coolant_cells: 800,
  rig_kits: 600,
  station_parts: 600,
}

/** A trader of the random run, which sends its requests from an address of its own. */
type ClientTrader = TestTrader & { readonly remoteAddress: string }

/**
 * A guest whose station has a Trade Dock at the delivery gate and {@link TRADER_INVENTORY}. It
 * reads the station once after `joinTrader`: the fixture writes
 * the buildings and the goods as rows, and that settle counts them in the stored net worth, which
 * `netWorthViolations` checks.
 */
async function joinFullTrader(world: World): Promise<TestTrader> {
  const trader = await joinTrader(world.app, { tradeDockLevel: GATE, inventory: TRADER_INVENTORY })
  await readStations(world, [trader])
  return trader
}

/** The terms the controller gives the next contract of a template, from its predecessor as stored. */
async function controllerTerms(
  predecessorWeekId: string,
  template: ContractTemplateRules,
  countedPlayerDays: number,
): Promise<ExpectedContractTerms> {
  const previous = await contractOf(predecessorWeekId, template)
  return sizeContract({
    previous: {
      rewardPerUnit: previous.rewardPerUnit,
      demandUnits: previous.demandUnits,
      committedUnits: previous.committedUnits,
      filledAfterMs: previous.filledAt === null ? null : previous.filledAt - WEEK.opensAt,
    },
    priceRange: template.priceRange,
    controller: template.controller,
    baseBudgetCredits: template.baseBudgetCredits,
    countedPlayerDays,
    minDailyActivePlayers: testContractRules.minDailyActivePlayers,
  })
}

/** Every invariant of `test/invariants.ts`, and the units that the trades and deliveries track. */
async function expectInvariants(
  expectedTerms: ReadonlyMap<string, ExpectedContractTerms>,
  unitsBefore: Readonly<Record<string, number>>,
): Promise<void> {
  expectNoViolations([
    ...(await ledgerViolations()),
    ...(await hubViolations()),
    ...(await contractViolations(testContractRules, expectedTerms)),
    ...(await tripViolations(FREIGHTER_SPEED)),
    ...(await eventViolations()),
    ...(await netWorthViolations(testGameConfig.netWorthValuation)),
  ])
  expect(await trackedUnits()).toEqual(unitsBefore)
}

/** Reads the station of every trader, which settles it to the clock time. */
async function readStations(world: World, traders: readonly TestTrader[]): Promise<void> {
  for (const trader of traders) {
    expectStatus(
      await world.app.inject({
        method: 'GET',
        url: '/v1/station',
        headers: { cookie: trader.cookie },
      }),
      200,
    )
  }
}

/** The contracts of the current week that a trader reads, with the units each still takes. */
async function currentContracts(
  world: World,
  trader: TestTrader,
): Promise<{ readonly id: string; readonly left: number }[]> {
  const response = await world.app.inject({
    method: 'GET',
    url: '/v1/contracts',
    headers: { cookie: trader.cookie },
  })
  expectStatus(response, 200)
  return response.json<ContractsResponse>().contracts.map((contract) => ({
    id: contract.id,
    left: contract.demand_units - contract.committed_units,
  }))
}

/** Adds the seed to the message of a failure, so that the run can be drawn again. */
function withSeed(error: unknown, seed: string): unknown {
  if (error instanceof Error) {
    error.message = `${error.message}\n(random run seed ${seed}: rerun with BELTWORK_INVARIANT_SEED=${seed})`
  }
  return error
}

/** A seeded source with the draws the random run needs. */
function drawsOf(random: Random01) {
  const int = (min: number, max: number) => min + Math.floor(random() * (max - min + 1))
  const pick = <T>(items: readonly T[]): T => {
    const item = items[int(0, items.length - 1)]
    if (item === undefined) {
      throw new Error('pick from an empty list')
    }
    return item
  }
  const some = <T>(items: readonly T[], most: number): T[] => {
    const left = [...items]
    const picked: T[] = []
    for (let count = int(1, Math.min(most, items.length)); count > 0; count -= 1) {
      picked.push(...left.splice(int(0, left.length - 1), 1))
    }
    return picked
  }
  return { int, pick, some, chance: (permille: number) => random() * 1000 < permille }
}

/** The outcome of one operation of the random run: the route it called and its status. */
type Outcome = { readonly operation: string; readonly status: number }

describe.runIf(runDbTests)('trade and delivery concurrency', () => {
  describe('random run', () => {
    /** Sunday evening, seven hours before `WEEK` closes: the run crosses into `NEXT_WEEK`. */
    const START = WEEK.closesAt - 7 * HOUR_MS
    const TRADERS = 8
    const ROUNDS = 30
    const OPERATIONS_PER_ROUND = 12
    const FIRST_WEEK_DEMAND = 150
    /** Registered players connected on each day before `NEXT_WEEK`, which its budgets count. */
    const DAILY_PLAYERS = 2

    async function randomRun(seed: string): Promise<void> {
      const draw = drawsOf(seededRandom01(seed))
      const world = await startWorld(START)
      const firstWeek = await openFirstWeek(world, FIRST_WEEK_DEMAND)
      await insertDailyPlayers(NEXT_WEEK, DAILY_PLAYERS)
      // Each trader sends from its own address, as real players do: the trade routes are
      // rate-limited per address (the `trade` budget of P7-07), and one shared address would spend
      // the budget of all eight.
      const traders: ClientTrader[] = []
      for (let index = 0; index < TRADERS; index += 1) {
        traders.push({ ...(await joinFullTrader(world)), remoteAddress: `10.0.0.${index + 1}` })
      }
      const unitsBefore = await trackedUnits()
      const outcomes: Outcome[] = []

      const tradeLines = (hubId: string): TradeLineBody[] => {
        const hub = testHubsConfig.hubs.find((candidate) => candidate.id === hubId)!
        return draw
          .some(
            hub.commodities.map((commodity) => commodity.resource_id),
            3,
          )
          .map((resourceId) =>
            draw.chance(550)
              ? sale(resourceId, draw.int(1, 150))
              : purchase(resourceId, draw.int(1, 60)),
          )
      }
      const hubIds = testHubsConfig.hubs.map((hub) => hub.id)

      const operations: Record<string, (trader: ClientTrader) => Promise<LightMyRequestResponse>> =
        {
          quote: (trader) => {
            const hubId = draw.pick(hubIds)
            return quoteTrade(world, trader, hubId, tradeLines(hubId))
          },
          trade: (trader) => {
            const hubId = draw.pick(hubIds)
            return commitTrade(world, trader, hubId, tradeLines(hubId))
          },
          delivery: async (trader) => {
            // Draw before the read, so the draws do not depend on the order the reads end in. A
            // line either takes what its contract still needs, up to 120 units, so that contracts
            // fill and parallel clients race for the last units, or a random quantity.
            const picked = draw.some(
              testContractRules.templates.map((_, index) => index),
              2,
            )
            const draws = picked.map(() => ({
              quantity: draw.int(1, 60),
              takeTheRest: draw.chance(400),
            }))
            const contracts = await currentContracts(world, trader)
            const lines = picked.map((contractIndex, index) => {
              const { id, left } = contracts[contractIndex]
              const { quantity, takeTheRest } = draws[index]
              return deliver(id, takeTheRest && left > 0 ? Math.min(left, 120) : quantity)
            })
            return commitDelivery(world, trader, lines)
          },
          station: (trader) =>
            world.app.inject({
              method: 'GET',
              url: '/v1/station',
              headers: { cookie: trader.cookie },
              remoteAddress: trader.remoteAddress,
            }),
          wallet: (trader) =>
            world.app.inject({
              method: 'GET',
              url: '/v1/wallet',
              headers: { cookie: trader.cookie },
              remoteAddress: trader.remoteAddress,
            }),
          contracts: (trader) =>
            world.app.inject({
              method: 'GET',
              url: '/v1/contracts',
              headers: { cookie: trader.cookie },
              remoteAddress: trader.remoteAddress,
            }),
        }
      const weighted = [
        ...Array<string>(3).fill('quote'),
        ...Array<string>(5).fill('trade'),
        ...Array<string>(3).fill('delivery'),
        'station',
        'wallet',
        'contracts',
      ]

      for (let round = 0; round < ROUNDS; round += 1) {
        const work: Promise<unknown>[] = []
        for (let index = 0; index < OPERATIONS_PER_ROUND; index += 1) {
          const operation = draw.pick(weighted)
          const run = operations[operation]
          const trader = draw.pick(traders)
          work.push(
            run(trader).then((response) => {
              // Every refusal of a valid request is a 409; anything else, a 500 from a deadlock
              // above all, fails the run.
              expect([200, 409], `${operation}: ${response.body}`).toContain(response.statusCode)
              outcomes.push({ operation, status: response.statusCode })
            }),
          )
        }
        if (draw.chance(300)) {
          // The worker runs beside the requests: the wake rows of the stations and, from the
          // boundary on, the event that opens the next week.
          work.push(runDueEvents(world.services))
        }
        if (round === ROUNDS / 2) {
          // The world bootstrap retunes one commodity under the hub lock while trades go on: the
          // first of the first hub, with a wider spread.
          const [hub] = testHubsConfig.hubs
          const [commodity] = hub?.commodities ?? []
          if (hub === undefined || commodity === undefined) {
            throw new Error('hubs.json lists no commodity')
          }
          const spread = (commodity.spread ?? testHubsConfig.defaults.spread) + 0.02
          work.push(
            bootstrapTestHubs(
              hubsConfigWith(hub.id, commodity.resource_id, { spread }),
              world.clock.now(),
            ),
          )
        }
        // Wait for every request of the round, also after a failure, so that none still runs
        // when the next test empties the database.
        const failure = (await Promise.allSettled(work)).find(
          (result) => result.status === 'rejected',
        )
        if (failure !== undefined) {
          throw failure.reason
        }
        // The invariants hold between any two rounds, with freighters on their way and credits
        // in transit, and not only once everything is home.
        await expectInvariants(firstWeek.terms, unitsBefore)
        world.clock.advance(draw.int(20, 50) * MINUTE_MS)
      }

      // Bring every freighter home and open the next week if nothing has yet.
      world.clock.advance(2 * DAY_MS)
      await runDueEvents(world.services)
      await readStations(world, traders)

      const counted = (operation: string) =>
        outcomes.filter((outcome) => outcome.operation === operation && outcome.status === 200)
          .length
      expect(outcomes).toHaveLength(ROUNDS * OPERATIONS_PER_ROUND)
      expect(counted('trade')).toBeGreaterThan(0)
      expect(counted('delivery')).toBeGreaterThan(0)

      // The contracts of the next week follow from the final progress of the first by the
      // controller, whatever ran first at the boundary.
      const nextWeekId = await weekIdOf(NEXT_WEEK)
      const playerDays = DAILY_PLAYERS * 7
      const expectedTerms = new Map(firstWeek.terms)
      for (const template of [MARS, MOON]) {
        expectedTerms.set(
          (await contractOf(nextWeekId, template)).id,
          await controllerTerms(firstWeek.contractWeekId, template, playerDays),
        )
      }
      await expectInvariants(expectedTerms, unitsBefore)
    }

    it('keeps every invariant through several hundred random quotes, trips and deliveries from parallel clients across a week boundary', async () => {
      const seed = process.env.BELTWORK_INVARIANT_SEED ?? String(Date.now())
      try {
        await randomRun(seed)
      } catch (error) {
        throw withSeed(error, seed)
      }
    }, 120_000)
  })

  describe('targeted', () => {
    it('commits two trips at one hub at the same instant: both succeed, and the second is priced on the stock the first left', async () => {
      const world = await startWorld(Date.parse('2027-01-06T12:00:00.000Z'))
      const first = await joinFullTrader(world)
      const second = await joinFullTrader(world)
      const unitsBefore = await trackedUnits()
      const hub = testHubsConfig.hubs.find((candidate) => candidate.id === 'ares_depot')!
      const commodity = hub.commodities.find((entry) => entry.resource_id === 'metal_plates')!
      const parameters = {
        targetStock: commodity.target_stock,
        maxStock: commodity.max_stock,
        basePrice: commodity.base_price,
        elasticity: commodity.elasticity ?? testHubsConfig.defaults.elasticity,
        spread: commodity.spread ?? testHubsConfig.defaults.spread,
      }

      // Both commits hold their own station and wait for the hub at the same clock instant.
      const held = await holdHubLock(hub.id)
      const both = [first, second].map((trader) =>
        committed(commitTrade(world, trader, hub.id, [sale('metal_plates', 300)])),
      )
      await releaseOnceBlocked(held, 2)
      const totals = (await Promise.all(both)).map((body) => body.trip.lines[0]?.total_credits)

      const atSeed = quoteSale(parameters, commodity.target_stock, 300)
      const afterFirst = quoteSale(parameters, commodity.target_stock + 300, 300)
      if (!atSeed.ok || !afterFirst.ok) {
        throw new Error('the config refuses a sale of 300 metal plates')
      }
      expect(totals.sort()).toEqual([afterFirst.totalCredits, atSeed.totalCredits].sort())
      const history = await pool.query<{ total: string; stock_after: string }>(
        `select total_credits::text as total, stock_after::text from hub_trades order by id`,
      )
      expect(history.rows).toEqual([
        { total: String(atSeed.totalCredits), stock_after: String(atSeed.stockAfter) },
        { total: String(afterFirst.totalCredits), stock_after: String(afterFirst.stockAfter) },
      ])
      await expectInvariants(new Map(), unitsBefore)
    })

    it('commits two deliveries for the last units of one contract at the same instant: one succeeds, the other is refused with what is left', async () => {
      const world = await startWorld(Date.parse('2027-01-06T12:00:00.000Z'))
      const week = await openFirstWeek(world, 10)
      const bea = await joinFullTrader(world)
      const cal = await joinFullTrader(world)
      const unitsBefore = await trackedUnits()

      const held = await holdCyclerLock(week.contractWeekId)
      const both = [bea, cal].map((trader) =>
        commitDelivery(world, trader, [deliver(week.marsContractId, 8)]),
      )
      await releaseOnceBlocked(held, 2)
      const answers = await Promise.all(both)

      expect(answers.map((answer) => answer.statusCode).sort()).toEqual([200, 409])
      expect(answers.find((answer) => answer.statusCode === 409)?.json()).toEqual({
        error: 'contract_demand_limit',
        details: [
          {
            message: expect.any(String) as string,
            path: ['lines', 0],
            contract_id: week.marsContractId,
            quantity: 8,
            max_quantity: 2,
          },
        ],
      })
      expect(await contractOf(week.contractWeekId, MARS)).toMatchObject({
        committedUnits: 8,
        filledAt: null,
      })
      await expectInvariants(week.terms, unitsBefore)
    })

    it('creates the next week beside delivery commits at the boundary without a deadlock, sized from a progress that no later commit changes', async () => {
      const world = await startWorld(WEEK.opensAt)
      const week = await openFirstWeek(world, 40)
      const traders: TestTrader[] = []
      for (let index = 0; index < 6; index += 1) {
        traders.push(await joinFullTrader(world))
      }
      // The last instant at which every trader still meets this week's cycler: the requests read
      // the clock before the boundary, and the creation runs at it, as a worker whose clock is at
      // `closes_at` does.
      const lastInstant = Math.min(
        ...traders.map(
          (trader) =>
            lastDeliveryInstant(configPathOf(WEEK), WEEK, trader.position, FREIGHTER_SPEED) ??
            WEEK.opensAt,
        ),
      )
      expect(lastInstant).toBeGreaterThan(WEEK.opensAt)
      world.clock.set(new Date(lastInstant))
      const unitsBefore = await trackedUnits()

      const held = await holdCyclerLock(week.contractWeekId)
      const commits = traders.map((trader) =>
        commitDelivery(world, trader, [deliver(week.marsContractId, 10)]),
      )
      const creation = ensureTestWeek(NEXT_WEEK)
      await releaseOnceBlocked(held, traders.length + 1)
      const [answers, created] = await Promise.all([Promise.all(commits), creation])

      expect(created.kind).toBe('created')
      for (const answer of answers) {
        if (answer.statusCode !== 200) {
          expectStatus(answer, 409)
          expect(['contract_closed', 'contract_demand_limit']).toContain(
            answer.json<{ error: string }>().error,
          )
        }
      }
      // A commit after the creation is refused, however early its clock.
      const late = await commitDelivery(world, traders[0], [deliver(week.marsContractId, 1)])
      expectStatus(late, 409)
      expect(late.json<{ error: string }>().error).toBe('contract_closed')

      const accepted = answers.filter((answer) => answer.statusCode === 200).length
      expect((await contractOf(week.contractWeekId, MARS)).committedUnits).toBe(10 * accepted)
      const nextWeekId = await weekIdOf(NEXT_WEEK)
      const expectedTerms = new Map(week.terms)
      for (const template of [MARS, MOON]) {
        expectedTerms.set(
          (await contractOf(nextWeekId, template)).id,
          await controllerTerms(week.contractWeekId, template, 0),
        )
      }
      await expectInvariants(expectedTerms, unitsBefore)
    })
  })

  describe('split invariance', () => {
    /** Wednesday noon of `WEEK`: the cycler is in reach of every station for days. */
    const T0 = Date.parse('2027-01-06T12:00:00.000Z')
    /** Long after the trip, the delivery, the rig and the upgrade have all ended. */
    const END = T0 + 2 * DAY_MS
    const ports = createStationPorts(db)

    async function loadStation(stationId: string): Promise<StationState> {
      const state = await db.transaction((tx) => ports.stationRepository.load(tx, stationId))
      if (state === null) {
        throw new Error(`station ${stationId} not found`)
      }
      return state
    }

    /** The journal rows of a station, by id. */
    async function journalOf(stationId: string) {
      const result = await pool.query<{
        id: string
        event_type: string
        description: string
        occurred_at: Date
      }>(
        `select id, event_type, description, occurred_at from player_journal_entries
         where station_id = $1`,
        [stationId],
      )
      return new Map(
        result.rows.map((row) => [
          row.id,
          {
            eventType: row.event_type,
            description: row.description,
            occurredAt: row.occurred_at.getTime(),
          },
        ]),
      )
    }

    /**
     * A station that, at `T0`, commits a trade trip, a delivery, a mining launch and an upgrade
     * through the routes, so that their arrivals, returns, the rig's phases and the upgrade's end
     * fall in the same interval. The starting goods pay for the upgrade of the docks to level 2.
     */
    async function busyStation(world: World): Promise<TestTrader> {
      const week = await openFirstWeek(world, 500)
      const trader = await joinFullTrader(world)
      await insertBuilding(trader.stationId, 'fusion_reactor', TEST_REACTOR_SLOT)
      const docksId = await insertBuilding(trader.stationId, 'mining_docks', 1)
      // The docks require a scanner to be upgraded.
      await insertBuilding(trader.stationId, 'scanner_survey', 5)
      const asteroidId = await insertMiningAsteroid(
        Math.min(trader.position.x + 400, 9_000),
        Math.min(trader.position.y + 300, 9_000),
      )
      await recordScan(trader.stationId, asteroidId)

      await committed(commitTrade(world, trader, 'ares_depot', [sale('metals', 120)]))
      await delivered(
        commitDelivery(world, trader, [
          deliver(week.marsContractId, 20),
          deliver(week.moonContractId, 15),
        ]),
      )
      for (const request of [
        { method: 'POST', url: '/v1/mining/operations', payload: { asteroid_id: asteroidId } },
        {
          method: 'PATCH',
          url: `/v1/station/buildings/${docksId}`,
          payload: { action: 'upgrade' },
        },
      ] as const) {
        expectStatus(
          await world.app.inject({ ...request, headers: { cookie: trader.cookie } }),
          200,
        )
      }
      return trader
    }

    it('settles a station with a trade trip, a delivery, a mining operation and an upgrade in one interval the same in one read as in several, and a second read at the same instant changes nothing', async () => {
      const splits = fc.uniqueArray(fc.integer({ min: 1, max: END - T0 - 1 }), {
        minLength: 1,
        maxLength: 6,
      })
      await fc.assert(
        fc.asyncProperty(splits, async (offsets) => {
          const world = await startWorld(T0)
          const trader = await busyStation(world)
          const before = await loadStation(trader.stationId)
          const journalBefore = await journalOf(trader.stationId)
          expect(before.lastSimulatedAt).toBe(T0)
          expect(before.tradeTrips).toHaveLength(2)
          expect(before.miningOperations).toHaveLength(1)

          // In several reads, each a settle that stores the station, then one more at the end.
          for (const offset of [...offsets].sort((left, right) => left - right).concat(END - T0)) {
            world.clock.set(new Date(T0 + offset))
            await readStations(world, [trader])
          }

          // In one run of the domain, from the stored state at `T0`.
          const once = simulateStation(before, T0, END, testGameConfig.stationRules)
          expect(once.state.tradeTrips.map((trip) => trip.phase)).toEqual([
            'completed',
            'completed',
          ])
          expect(once.state.miningOperations.map((operation) => operation.completedAt)).toEqual([
            expect.any(Number),
          ])
          // `load` reads the trips that are not completed and the operations without
          // `completed_at`: the stored rows of the others are written, and not loaded again.
          const after = await loadStation(trader.stationId)
          expect(after).toEqual({
            ...once.state,
            tradeTrips: once.state.tradeTrips.filter((trip) => trip.phase !== 'completed'),
            miningOperations: once.state.miningOperations.filter(
              (operation) => operation.completedAt === null,
            ),
          })
          // Settling again to the same instant changes nothing.
          await readStations(world, [trader])
          expect(await loadStation(trader.stationId)).toEqual(after)
          expect(
            after.buildings.find((building) => building.buildingType === 'mining_docks'),
          ).toMatchObject({ level: 2, upgrade: null })
          const written = [...(await journalOf(trader.stationId))]
            .filter(([id]) => !journalBefore.has(id))
            .map(([, row]) => row)
          const expected = once.journal
            .map((entry) => toStationJournalRecord(entry, testGameConfig.catalog))
            .map(({ eventType, description, occurredAt }) => ({
              eventType,
              description,
              occurredAt,
            }))
          type Row = { eventType: string; description: string; occurredAt: number }
          const order = (left: Row, right: Row) =>
            left.occurredAt - right.occurredAt ||
            left.eventType.localeCompare(right.eventType) ||
            left.description.localeCompare(right.description)
          expect([...written].sort(order)).toEqual([...expected].sort(order))
        }),
        { numRuns: 6 },
      )
    }, 120_000)
  })
})
