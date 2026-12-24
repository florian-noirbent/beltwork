import type { StationSnapshotResponse } from '@beltwork/contracts'
import { eq } from 'drizzle-orm'
import type { FastifyInstance, LightMyRequestResponse } from 'fastify'
import { describe, expect, it } from 'vitest'
import { db } from '../db/client.js'
import { players, stationNetWorth } from '../db/schema.js'
import {
  DELIVERY_TEST_WEEK,
  EXAMPLE_CYCLER_PATH,
  insertDeliveryContracts,
} from '../test/deliveryTripFixtures.js'
import { runDueEvents } from '../test/dueEvents.js'
import { bootstrapTestHubs } from '../test/hubFixtures.js'
import { expectNoViolations, netWorthViolations } from '../test/invariants.js'
import { insertMiningAsteroid, launchRig, seedMiningStation } from '../test/miningFixtures.js'
import {
  insertBuilding,
  TEST_STORAGE_SLOT,
  TEST_UPGRADE_FUNDS,
  testConstruction,
} from '../test/stationFixtures.js'
import { createTestClock, type TestClock } from '../test/testClock.js'
import { clearTestDatabase } from '../test/testDatabase.js'
import { testGameConfig } from '../test/testGameConfig.js'
import { buildTestServerWithServices } from '../test/testServer.js'
import {
  commitDelivery,
  commitTrade,
  deliver,
  expectStatus,
  purchase,
  sale,
} from '../test/tradeRequests.js'
import { joinTrader, type TestTrader } from '../test/tradeTripFixtures.js'
import type { AppServices } from '../types/api.js'
import { recallMiningOperationForPlayer } from './mining.service.js'
import { createStationForPlayer, getStationSnapshotForPlayer } from './station.service.js'

/**
 * The writers of the stored net worth (ADR-0012, section 4) against Postgres: the creation of a
 * station, every settle (a read, a wake) and every command that changes what a station holds. Each
 * test first sets the station's row to zero, so the row is right afterwards only if the step wrote
 * it, and then checks every row against a count of the stored rows of its station
 * (`netWorthViolations`).
 */

const runDbTests = process.env.RUN_DB_TESTS === '1'
const HOUR_MS = 3_600_000
const DAY_MS = 24 * HOUR_MS
const GATE = testGameConfig.catalog.config.contracts.min_trade_dock_level
/** A free slot beside the storage and the Trade Dock of `joinTrader`. */
const BUILD_SLOT = 5
const REFINERY_SLOT = 6

type World = {
  readonly app: FastifyInstance
  readonly services: AppServices
  readonly clock: TestClock
}

function startWorld(at?: number): World {
  const clock = createTestClock(at === undefined ? undefined : new Date(at))
  const { app, services } = buildTestServerWithServices({
    checkReadiness: () => Promise.resolve(),
    clock,
  })
  return { app, services, clock }
}

/** Sets the stored net worth of a station to zero, as if no step had written it. */
async function forgetNetWorth(stationId: string): Promise<void> {
  const [row] = await db
    .update(stationNetWorth)
    .set({
      netWorth: 0,
      credits: 0,
      inventoryCredits: 0,
      freighterCargoCredits: 0,
      buildingsCredits: 0,
      updatedAt: new Date(0),
    })
    .where(eq(stationNetWorth.stationId, stationId))
    .returning({ stationId: stationNetWorth.stationId })
  expect(row, `station ${stationId} has a stored net worth to forget`).toBeDefined()
}

/** The stored net worth of a station. */
async function storedNetWorth(stationId: string) {
  const [row] = await db
    .select()
    .from(stationNetWorth)
    .where(eq(stationNetWorth.stationId, stationId))
  if (!row) {
    throw new Error(`station ${stationId} has no stored net worth`)
  }
  return row
}

/** Every station's row equals the count of its stored rows. */
async function expectNetWorthsCounted(): Promise<void> {
  expectNoViolations(await netWorthViolations(testGameConfig.netWorthValuation))
}

/**
 * Forgets the station's row, runs a step, and expects every row to be counted again, the station's
 * with a value above zero. A step that answers over HTTP must answer `200`.
 */
async function expectStepCounts(stationId: string, step: () => Promise<unknown>): Promise<void> {
  await forgetNetWorth(stationId)
  const response = await step()
  if (isInjectResponse(response)) {
    expectStatus(response, 200)
  }
  await expectNetWorthsCounted()
  expect((await storedNetWorth(stationId)).netWorth).toBeGreaterThan(0)
}

function isInjectResponse(value: unknown): value is LightMyRequestResponse {
  return typeof value === 'object' && value !== null && 'statusCode' in value
}

function readStation(world: World, trader: TestTrader): Promise<LightMyRequestResponse> {
  return world.app.inject({
    method: 'GET',
    url: '/v1/station',
    headers: { cookie: trader.cookie },
  })
}

describe.runIf(runDbTests)('stored net worth writers', () => {
  it('counts the station a new player gets when it is created', async () => {
    await clearTestDatabase()
    const { services } = startWorld()
    const [player] = await db
      .insert(players)
      .values({ displayName: 'Newcomer', authType: 'guest' })
      .returning({ id: players.id })
    if (!player) {
      throw new Error('no player inserted')
    }

    const stationId = await createStationForPlayer(services, player.id)

    await expectNetWorthsCounted()
    const row = await storedNetWorth(stationId)
    expect(row.playerId).toBe(player.id)
    expect(row.credits).toBe(testGameConfig.catalog.config.newStation.starting_credits)
    expect(row.inventoryCredits).toBeGreaterThan(0)
  })

  it('leaves the row as it is when a settle changes none of its values', async () => {
    await clearTestDatabase()
    const world = startWorld()
    const trader = await joinTrader(world.app)
    await readStation(world, trader)
    const before = await storedNetWorth(trader.stationId)

    world.clock.advance(1)
    expectStatus(await readStation(world, trader), 200)

    expect(await storedNetWorth(trader.stationId)).toEqual(before)
  })

  it('counts the station again at every settle: a read, and the wake that finishes a construction', async () => {
    await clearTestDatabase()
    const world = startWorld()
    const trader = await joinTrader(world.app, { inventory: TEST_UPGRADE_FUNDS })

    world.clock.advance(HOUR_MS)
    await expectStepCounts(trader.stationId, () => readStation(world, trader))
    expect((await storedNetWorth(trader.stationId)).updatedAt).toEqual(world.clock.now())

    const build = await world.app.inject({
      method: 'POST',
      url: '/v1/station/buildings',
      headers: { cookie: trader.cookie },
      payload: { building_type: 'radiators', slot_index: BUILD_SLOT },
    })
    expectStatus(build, 200)
    world.clock.advance(testConstruction('radiators', 1).durationMs)
    await expectStepCounts(trader.stationId, () => runDueEvents(world.services))
    const snapshot = await readStation(world, trader)
    const radiators = snapshot
      .json<StationSnapshotResponse>()
      .buildings.find((building) => building.building_type === 'radiators')
    expect(radiators?.level).toBe(1)
  })

  it('counts the station at a construction, an upgrade and their cancels', async () => {
    await clearTestDatabase()
    const world = startWorld()
    // The storage of `joinTrader` is at level 5: enough of every resource its level 6 costs.
    const funds: Record<string, number> = { ...TEST_UPGRADE_FUNDS }
    for (const [resourceId, units] of Object.entries(testConstruction('storage', 6).cost)) {
      funds[resourceId] = Math.max(funds[resourceId] ?? 0, units)
    }
    const trader = await joinTrader(world.app, { inventory: funds })
    const buildingAt = async (slotIndex: number): Promise<string> => {
      const id = (await readStation(world, trader))
        .json<StationSnapshotResponse>()
        .buildings.find((building) => building.slot_index === slotIndex)?.id
      if (id === undefined) {
        throw new Error(`the trader has no building in slot ${String(slotIndex)}`)
      }
      return id
    }
    const act = (buildingId: string, action: 'upgrade' | 'cancel') => () =>
      world.app.inject({
        method: 'PATCH',
        url: `/v1/station/buildings/${buildingId}`,
        headers: { cookie: trader.cookie },
        payload: { action },
      })

    await expectStepCounts(trader.stationId, () =>
      world.app.inject({
        method: 'POST',
        url: '/v1/station/buildings',
        headers: { cookie: trader.cookie },
        payload: { building_type: 'radiators', slot_index: BUILD_SLOT },
      }),
    )
    await expectStepCounts(trader.stationId, act(await buildingAt(BUILD_SLOT), 'cancel'))
    const storageId = await buildingAt(TEST_STORAGE_SLOT)
    await expectStepCounts(trader.stationId, act(storageId, 'upgrade'))
    await expectStepCounts(trader.stationId, act(storageId, 'cancel'))
  })

  it('counts the station when production starts and stops', async () => {
    await clearTestDatabase()
    const world = startWorld()
    const trader = await joinTrader(world.app, { inventory: { metals: 500 } })
    const refineryId = await insertBuilding(trader.stationId, 'refinery', REFINERY_SLOT)
    const production = `/v1/station/buildings/${refineryId}/production`

    await expectStepCounts(trader.stationId, () =>
      world.app.inject({
        method: 'PUT',
        url: production,
        headers: { cookie: trader.cookie },
        payload: { blueprint_id: 'refine_metal_plates', mode: 'continuous' },
      }),
    )
    world.clock.advance(HOUR_MS)
    await expectStepCounts(trader.stationId, () =>
      world.app.inject({ method: 'DELETE', url: production, headers: { cookie: trader.cookie } }),
    )
  })

  it('counts the station when a rig is launched, recalled and comes home', async () => {
    await clearTestDatabase()
    const world = startWorld()
    const miner = await seedMiningStation(1_000, 1_000)
    const asteroidId = await insertMiningAsteroid(1_200, 1_000)
    // The seeded station has never been settled: its first settle writes its row.
    await createRowBySettle(world, miner.playerId)

    let operationId = ''
    await expectStepCounts(miner.stationId, async () => {
      operationId = (await launchRig(world.services, miner, asteroidId)).operationId
    })
    // The rig arrives after 40 seconds and mines for two and a half minutes.
    world.clock.advance(2 * 60_000)
    await expectStepCounts(miner.stationId, () =>
      recallMiningOperationForPlayer(world.services, miner.playerId, { operationId }),
    )
    world.clock.advance(DAY_MS)
    await expectStepCounts(miner.stationId, () => runDueEvents(world.services))
  })

  it('counts the station at a hub trade, and when its freighter brings the goods home', async () => {
    await clearTestDatabase()
    await bootstrapTestHubs()
    const world = startWorld()
    const trader = await joinTrader(world.app, { inventory: { water: 500, metals: 500 } })
    const hubId = 'ares_depot'

    await expectStepCounts(trader.stationId, () =>
      commitTrade(world, trader, hubId, [sale('metals', 50), purchase('water', 20)]),
    )
    const onFreighter = await storedNetWorth(trader.stationId)
    expect(onFreighter.freighterCargoCredits).toBeGreaterThan(0)

    world.clock.advance(DAY_MS)
    await expectStepCounts(trader.stationId, () => runDueEvents(world.services))
    const home = await storedNetWorth(trader.stationId)
    expect(home.freighterCargoCredits).toBe(0)
  })

  it('counts the station at a delivery to a contract', async () => {
    await clearTestDatabase()
    await bootstrapTestHubs()
    const contracts = await insertDeliveryContracts(DELIVERY_TEST_WEEK, {
      path: EXAMPLE_CYCLER_PATH,
    })
    const world = startWorld(Date.parse('2027-01-06T12:00:00.000Z'))
    const trader = await joinTrader(world.app, {
      tradeDockLevel: GATE,
      inventory: { station_parts: 100 },
    })

    await expectStepCounts(trader.stationId, () =>
      commitDelivery(world, trader, [deliver(contracts.marsContractId, 10)]),
    )
  })
})

/** Settles the station of a player through a read of the service, which writes its first row. */
async function createRowBySettle(world: World, playerId: string): Promise<void> {
  await getStationSnapshotForPlayer(world.services, playerId)
  await expectNetWorthsCounted()
}
