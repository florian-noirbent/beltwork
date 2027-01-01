import type {
  AwaySummaryResponse,
  HelpResponse,
  MapShipsResponse,
  MapSnapshotResponse,
  SendHelpResponse,
  StationSnapshotResponse,
  TradeTripsResponse,
} from '@beltwork/contracts'
import { distanceUnits, travelDurationMs } from '@beltwork/domain'
import { and, eq, isNull, sql } from 'drizzle-orm'
import type { FastifyInstance, LightMyRequestResponse } from 'fastify'
import { describe, expect, it } from 'vitest'
import {
  netWorthValuationFromCatalog,
  recountStationNetWorths,
} from '../application/leaderboard/station-net-worth.js'
import { db } from '../db/client.js'
import {
  domainEvents,
  helpRequests,
  playerJournalEntries,
  players,
  stationNetWorth,
  stations,
  tradeTrips,
} from '../db/schema.js'
import { stationNetWorthRecount } from '../services/world-bootstrap.service.js'
import { deletePlayerUnderStationLock } from '../services/session.service.js'
import { bootstrapTestHubs } from '../test/hubFixtures.js'
import {
  expectNoViolations,
  netWorthViolations,
  trackedUnits,
  tripViolations,
} from '../test/invariants.js'
import { holdStationLock, waitUntilBlockedBy } from '../test/rowLocks.js'
import { createTestClock, type TestClock } from '../test/testClock.js'
import { clearTestDatabase } from '../test/testDatabase.js'
import { testGameCatalog, testGameConfig } from '../test/testGameConfig.js'
import { buildTestServerWithServices } from '../test/testServer.js'
import { expectStatus } from '../test/tradeRequests.js'
import { joinTrader, type TestTrader } from '../test/tradeTripFixtures.js'
import type { AppServices } from '../types/api.js'

const runDbTests = process.env.RUN_DB_TESTS === '1'
const HOUR_MS = 3_600_000
const DAY_MS = 24 * HOUR_MS
const OPEN_MS = testGameCatalog.config.help.request_open_hours * HOUR_MS
const FREIGHTER_SPEED = testGameConfig.tradeDock.freighter.moveSpeedUnitsPerMin
const DAY_START = Date.parse('2027-03-10T00:00:00.000Z')
/** Enough of everything for any crate of a young station. */
const PLENTY = { water: 9_000, metals: 9_000, conductors: 9_000, carbon_materials: 9_000 }

type World = {
  readonly app: FastifyInstance
  readonly services: AppServices
  readonly clock: TestClock
}

async function startWorld(): Promise<World> {
  await clearTestDatabase()
  await bootstrapTestHubs()
  // At the start of a day, so that a test knows when the next one begins.
  const clock = createTestClock(new Date(DAY_START))
  return { ...buildTestServerWithServices({ clock }), clock }
}

function request(
  { app }: World,
  { cookie }: Pick<TestTrader, 'cookie'>,
  method: 'GET' | 'POST' | 'DELETE',
  url: string,
  options: { payload?: object; key?: string } = {},
): Promise<LightMyRequestResponse> {
  return app.inject({
    method,
    url,
    headers: {
      cookie,
      ...(options.key === undefined ? {} : { 'idempotency-key': options.key }),
    },
    ...(options.payload === undefined ? {} : { payload: options.payload }),
  })
}

async function read<T>(response: Promise<LightMyRequestResponse>): Promise<T> {
  const answered = await response
  expectStatus(answered, 200)
  return answered.json<T>()
}

async function expectRefused(
  response: Promise<LightMyRequestResponse>,
  status: number,
  error: string,
): Promise<void> {
  const answered = await response
  expectStatus(answered, status)
  expect(answered.json()).toMatchObject({ error })
}

const helpOf = (world: World, player: TestTrader) =>
  read<HelpResponse>(request(world, player, 'GET', '/v1/help'))

function ask(world: World, player: TestTrader, optionId: string) {
  return request(world, player, 'POST', '/v1/help/request', { payload: { option_id: optionId } })
}

function send(world: World, player: TestTrader, requestId: string, key?: string) {
  return request(world, player, 'POST', `/v1/help/requests/${requestId}/send`, {
    ...(key === undefined ? {} : { key }),
  })
}

/** The player's first offered crate. */
async function openRequest(world: World, player: TestTrader) {
  const [option] = (await helpOf(world, player)).options
  const { request: open } = await read<HelpResponse>(ask(world, player, option.id))
  return open!
}

async function checkInvariants(): Promise<void> {
  expectNoViolations([
    ...(await netWorthViolations(netWorthValuationFromCatalog(testGameCatalog))),
    ...(await tripViolations(FREIGHTER_SPEED)),
  ])
}

const inventoryOf = async (world: World, player: TestTrader) =>
  new Map(
    (
      await read<StationSnapshotResponse>(request(world, player, 'GET', '/v1/station'))
    ).inventory.map((line) => [line.resource_key, line.amount]),
  )

describe.runIf(runDbTests)('help routes', () => {
  it('offers three different crates, the same ones until one is sent', async () => {
    const world = await startWorld()
    const player = await joinTrader(world.app)

    const first = await helpOf(world, player)
    expect(first).toMatchObject({
      belt_reputation: 0,
      request: null,
      next_request_at: null,
      requests_left: 2,
      incoming: [],
    })
    expect(new Set(first.options.map(({ id }) => id)).size).toBe(3)
    world.clock.advance(HOUR_MS)
    expect((await helpOf(world, player)).options).toEqual(first.options)

    const picked = first.options[1]
    const open = await read<HelpResponse>(ask(world, player, picked.id))
    expect(open).toMatchObject({
      options: [],
      request: {
        resources: picked.resources,
        reputation: picked.reputation,
        expires_at: new Date(DAY_START + HOUR_MS + OPEN_MS).toISOString(),
      },
      next_request_at: null,
      requests_left: 1,
    })
    await expectRefused(ask(world, player, picked.id), 409, 'help_already_requested')

    const withdrawn = await read<HelpResponse>(request(world, player, 'DELETE', '/v1/help/request'))
    expect(withdrawn).toEqual(first)
    await expectRefused(
      request(world, player, 'DELETE', '/v1/help/request'),
      404,
      'help_request_not_found',
    )
    await expectRefused(ask(world, player, 'another'), 409, 'help_option_not_offered')
  })

  it('sends the whole crate with a freighter of the helper, for belt reputation', async () => {
    const world = await startWorld()
    const receiver = await joinTrader(world.app)
    const helper = await joinTrader(world.app, { inventory: PLENTY })
    const open = await openRequest(world, receiver)
    const before = await trackedUnits()
    const sentAt = world.clock.now().getTime()

    const sent = await read<SendHelpResponse>(send(world, helper, open.id, 'help-key'))

    const legMs = travelDurationMs(
      distanceUnits(helper.position, receiver.position),
      FREIGHTER_SPEED,
    )
    expect(sent).toEqual({
      trip: {
        id: sent.trip.id,
        destination: 'station',
        help_request_id: open.id,
        phase: 'outbound',
        launched_at: new Date(sentAt).toISOString(),
        arrive_at: new Date(sentAt + legMs).toISOString(),
        return_at: new Date(sentAt + 2 * legMs).toISOString(),
        meeting_point: receiver.position,
        transit_credits: 0,
        lines: open.resources.map(({ resource_key, amount }) => ({
          side: 'help',
          resource_id: resource_key,
          quantity: amount,
        })),
      },
      reputation: open.reputation,
      belt_reputation: open.reputation,
    })
    expect(await read(send(world, helper, open.id, 'help-key'))).toEqual(sent)
    await expectRefused(send(world, helper, open.id), 404, 'help_request_not_found')

    const held = await inventoryOf(world, helper)
    for (const { resource_key, amount } of open.resources) {
      expect(held.get(resource_key)).toBe(9_000 - amount)
    }
    const { trips } = await read<TradeTripsResponse>(
      request(world, helper, 'GET', '/v1/trade/trips'),
    )
    // The stored lines come back in the order of their resources.
    expect(trips).toEqual([
      {
        ...sent.trip,
        lines: [...sent.trip.lines].sort((left, right) =>
          left.resource_id < right.resource_id ? -1 : 1,
        ),
      },
    ])
    expect(await helpOf(world, receiver)).toEqual({
      belt_reputation: 0,
      options: expect.objectContaining({ length: 3 }) as HelpResponse['options'],
      request: null,
      next_request_at: null,
      requests_left: 1,
      incoming: [
        {
          id: open.id,
          resources: open.resources,
          reputation: open.reputation,
          sender_name: expect.any(String) as string,
          arrive_at: sent.trip.arrive_at,
        },
      ],
    })
    expect(await trackedUnits()).toEqual(before)
    await checkInvariants()

    // The world bootstrap counts the same reputation again.
    await db.update(stationNetWorth).set({ beltReputation: 0, reputationScore: 0 })
    await recountStationNetWorths({
      recount: stationNetWorthRecount(world.services),
      netWorths: world.services.stationNetWorths,
      netWorthValuation: netWorthValuationFromCatalog(testGameCatalog),
    })
    await checkInvariants()
  })

  it('brings the crate at its arrival, even over the storage capacity, and the freighter home', async () => {
    const world = await startWorld()
    const receiver = await joinTrader(world.app, { inventory: { water: 1_000_000 } })
    const helper = await joinTrader(world.app, { inventory: PLENTY })
    const open = await openRequest(world, receiver)
    const { trip } = await read<SendHelpResponse>(send(world, helper, open.id))

    // The worker wakes the receiver for the crate, though only the helper's station was settled.
    const [wake] = await db
      .select({ dueAt: domainEvents.dueAt })
      .from(domainEvents)
      .where(eq(domainEvents.stationId, receiver.stationId))
    expect(wake?.dueAt.getTime()).toBeLessThanOrEqual(Date.parse(trip.arrive_at))

    world.clock.set(new Date(Date.parse(trip.arrive_at) - 1))
    // The station burns water meanwhile.
    const other = open.resources.find(({ resource_key }) => resource_key !== 'water')!
    const held = (await inventoryOf(world, receiver)).get(other.resource_key) ?? 0
    world.clock.set(new Date(trip.arrive_at))
    expect((await inventoryOf(world, receiver)).get(other.resource_key)).toBe(held + other.amount)
    expect((await helpOf(world, receiver)).incoming).toEqual([])
    const [row] = await db.select().from(helpRequests).where(eq(helpRequests.id, open.id))
    expect(row?.receivedAt).not.toBeNull()

    world.clock.set(new Date(trip.return_at))
    const home = await read<TradeTripsResponse>(request(world, helper, 'GET', '/v1/trade/trips'))
    expect(home.trips.filter(({ phase }) => phase !== 'completed')).toEqual([])
    await checkInvariants()

    const types = async (player: TestTrader) =>
      (
        await db
          .select({ type: playerJournalEntries.eventType })
          .from(playerJournalEntries)
          .where(
            and(
              eq(playerJournalEntries.playerId, player.playerId),
              sql`${playerJournalEntries.eventType} like 'station.help.%'`,
            ),
          )
          .orderBy(playerJournalEntries.occurredAt)
      ).map(({ type }) => type)
    expect(await types(receiver)).toEqual(['station.help.answered.v1', 'station.help.received.v1'])
    expect(await types(helper)).toEqual(['station.help.sent.v1', 'station.help.returned.v1'])
  })

  it('takes two requests a day, with new crates after each, and more at midnight UTC', async () => {
    const world = await startWorld()
    const receiver = await joinTrader(world.app)
    const helper = await joinTrader(world.app, { inventory: PLENTY, tradeDockLevel: 5 })
    const first = (await helpOf(world, receiver)).options
    await read(send(world, helper, (await openRequest(world, receiver)).id))
    const second = (await helpOf(world, receiver)).options
    expect(second).toHaveLength(3)
    expect(second).not.toEqual(first)
    await read(send(world, helper, (await openRequest(world, receiver)).id))

    expect(await helpOf(world, receiver)).toMatchObject({
      options: [],
      request: null,
      requests_left: 0,
      next_request_at: new Date(DAY_START + DAY_MS).toISOString(),
    })
    world.clock.set(new Date(DAY_START + DAY_MS - 1))
    await expectRefused(ask(world, receiver, second[0].id), 409, 'help_not_ready')
    world.clock.advance(1)
    const next = await helpOf(world, receiver)
    expect(next).toMatchObject({ next_request_at: null, requests_left: 2 })
    await read(ask(world, receiver, next.options[0].id))
  })

  it('expires a request that nobody answers, which counts for its day', async () => {
    const world = await startWorld()
    const receiver = await joinTrader(world.app)
    const helper = await joinTrader(world.app, { inventory: PLENTY })
    const first = (await helpOf(world, receiver)).options
    const open = await openRequest(world, receiver)
    const isOnMap = async () =>
      (await read<MapSnapshotResponse>(request(world, helper, 'GET', '/v1/map'))).stations.some(
        ({ help_request: shown }) => shown !== null,
      )

    world.clock.advance(OPEN_MS - 1)
    expect((await helpOf(world, receiver)).request).toEqual(open)
    expect(await isOnMap()).toBe(true)
    world.clock.advance(1)

    const expired = await helpOf(world, receiver)
    expect(expired).toMatchObject({ request: null, requests_left: 1, next_request_at: null })
    expect(expired.options).not.toEqual(first)
    expect(await isOnMap()).toBe(false)
    await expectRefused(send(world, helper, open.id), 404, 'help_request_not_found')
    await expectRefused(
      request(world, receiver, 'DELETE', '/v1/help/request'),
      404,
      'help_request_not_found',
    )
    await read(ask(world, receiver, expired.options[0].id))
  })

  it('counts a request for the day it was made, when it stays open past midnight UTC', async () => {
    const world = await startWorld()
    const receiver = await joinTrader(world.app)
    world.clock.set(new Date(DAY_START + DAY_MS - HOUR_MS))
    const open = await openRequest(world, receiver)
    world.clock.advance(2 * HOUR_MS)

    expect(await helpOf(world, receiver)).toMatchObject({ request: open, requests_left: 2 })
  })

  it('answers a repeated send from its key, without a second crate', async () => {
    const world = await startWorld()
    const receiver = await joinTrader(world.app)
    const helper = await joinTrader(world.app, { inventory: PLENTY, tradeDockLevel: 5 })
    const open = await openRequest(world, receiver)

    const sent = await read<SendHelpResponse>(send(world, helper, open.id, 'help-key'))
    expect(await read(send(world, helper, open.id, 'help-key'))).toEqual(sent)

    expect(await db.$count(tradeTrips)).toBe(1)
    expect((await helpOf(world, helper)).belt_reputation).toBe(open.reputation)
    const other = await openRequest(world, receiver)
    await expectRefused(send(world, helper, other.id, 'help-key'), 422, 'idempotency_key_reused')
  })

  it('offers better crates to a station of a higher tier', async () => {
    const world = await startWorld()
    const young = await joinTrader(world.app, { storageLevel: 1 })
    const grown = await joinTrader(world.app, { storageLevel: 10, tradeDockLevel: 10 })
    const best = async (player: TestTrader) =>
      Math.max(...(await helpOf(world, player)).options.map(({ reputation }) => reputation))
    expect(await best(grown)).toBeGreaterThan(await best(young))
  })

  it('refuses a helper that cannot send the whole crate, and changes nothing', async () => {
    const world = await startWorld()
    const receiver = await joinTrader(world.app, { inventory: PLENTY })
    const open = await openRequest(world, receiver)
    const [line] = open.resources
    const short = await joinTrader(world.app, {
      inventory: { ...PLENTY, [line.resource_key]: line.amount - 1 },
    })

    await expectRefused(send(world, short, open.id), 409, 'insufficient_inventory')
    await expectRefused(send(world, receiver, open.id), 409, 'own_help_request')
    await expectRefused(
      send(world, short, '00000000-0000-4000-8000-0000000000ff'),
      404,
      'help_request_not_found',
    )
    expect((await helpOf(world, receiver)).request).toEqual(open)
    expect(await db.select().from(tradeTrips)).toEqual([])
  })

  it('takes one of two helpers that send at once', async () => {
    const world = await startWorld()
    const receiver = await joinTrader(world.app)
    const helpers = [
      await joinTrader(world.app, { inventory: PLENTY }),
      await joinTrader(world.app, { inventory: PLENTY }),
    ]
    const open = await openRequest(world, receiver)

    const held = await holdStationLock(receiver.stationId)
    const answers = Promise.all(helpers.map((helper) => send(world, helper, open.id)))
    await waitUntilBlockedBy(held.pid, 1)
    await held.commit()

    expect((await answers).map(({ statusCode }) => statusCode).sort()).toEqual([200, 404])
    expect(await db.select().from(tradeTrips)).toHaveLength(1)
    for (const helper of helpers) {
      await helpOf(world, helper)
    }
    await checkInvariants()
  })

  it('lets two players help each other at once without a deadlock', async () => {
    const world = await startWorld()
    const one = await joinTrader(world.app, { inventory: PLENTY })
    const other = await joinTrader(world.app, { inventory: PLENTY })
    const asks = [await openRequest(world, one), await openRequest(world, other)]

    const answers = await Promise.all([
      send(world, one, asks[1].id),
      send(world, other, asks[0].id),
    ])

    expect(answers.map(({ statusCode }) => statusCode)).toEqual([200, 200])
    await checkInvariants()
  })

  it('shows an open request on the map until it is sent, and to a client that polls', async () => {
    const world = await startWorld()
    const receiver = await joinTrader(world.app)
    const helper = await joinTrader(world.app, { inventory: PLENTY })
    const onMap = async () =>
      (await read<MapSnapshotResponse>(request(world, helper, 'GET', '/v1/map'))).stations.find(
        ({ id }) => id === receiver.stationId,
      )?.help_request
    const poll = (since?: string) =>
      read<MapShipsResponse>(
        request(
          world,
          helper,
          'GET',
          since === undefined ? '/v1/map/ships' : `/v1/map/ships?since=${since}`,
        ),
      )
    expect(await onMap()).toBeNull()
    const { cursor } = await poll()

    const open = await openRequest(world, receiver)
    expect(await onMap()).toEqual(open)
    const asked = await poll(cursor)
    expect(asked.is_full).toBe(false)
    expect(asked.stations).toMatchObject([{ id: receiver.stationId, help_request: open }])

    await read(send(world, helper, open.id))
    expect(await onMap()).toBeNull()
    expect((await poll(asked.cursor)).stations).toMatchObject([
      { id: receiver.stationId, help_request: null },
    ])
  })

  it('tells a player who was away what the crate brought', async () => {
    const world = await startWorld()
    const receiver = await joinTrader(world.app)
    const helper = await joinTrader(world.app, { inventory: PLENTY })
    const open = await openRequest(world, receiver)
    await read(send(world, helper, open.id))
    await db
      .update(players)
      .set({ awaySince: world.clock.now() })
      .where(eq(players.id, receiver.playerId))
    world.clock.advance(OPEN_MS)

    const { summary } = await read<AwaySummaryResponse>(
      request(world, receiver, 'GET', '/v1/journal/away-summary'),
    )

    expect(summary?.help_received).toEqual(
      [...open.resources].sort((left, right) => (left.resource_key < right.resource_key ? -1 : 1)),
    )
  })

  it('keeps a crate on its way when its sender goes, and drops the open request of a deleted player', async () => {
    const world = await startWorld()
    const receiver = await joinTrader(world.app)
    const helper = await joinTrader(world.app, { inventory: PLENTY })
    const open = await openRequest(world, receiver)
    const { trip } = await read<SendHelpResponse>(send(world, helper, open.id))
    await openRequest(world, helper)

    expect(await deletePlayerUnderStationLock(world.services, helper.playerId)).toBe(true)

    expect(await db.select().from(helpRequests).where(isNull(helpRequests.sentAt))).toEqual([])
    expect((await helpOf(world, receiver)).incoming).toMatchObject([{ sender_name: null }])
    const line = open.resources.find(({ resource_key }) => resource_key !== 'water')!
    const held = (await inventoryOf(world, receiver)).get(line.resource_key) ?? 0
    world.clock.set(new Date(trip.arrive_at))
    expect((await inventoryOf(world, receiver)).get(line.resource_key)).toBe(held + line.amount)

    // And the other way round: the receiver goes while a crate is on its way.
    const second = await joinTrader(world.app)
    const friend = await joinTrader(world.app, { inventory: PLENTY })
    await read(send(world, friend, (await openRequest(world, second)).id))
    expect(await deletePlayerUnderStationLock(world.services, second.playerId)).toBe(true)
    world.clock.advance(OPEN_MS)
    expect((await helpOf(world, friend)).belt_reputation).toBeGreaterThan(0)
    expect(await db.select({ id: stations.id }).from(stations)).toHaveLength(2)
    await checkInvariants()
  })
})
