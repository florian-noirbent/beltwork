import type { StationSnapshotResponse } from '@beltwork/contracts'
import { eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { db } from '../db/client.js'
import { asteroid, playerJournalEntries, stationBuildings, stations } from '../db/schema.js'
import { createTestServices } from '../test/createTestServices.js'
import { runDueEvents } from '../test/dueEvents.js'
import { expectNoViolations, netWorthViolations, queueViolations } from '../test/invariants.js'
import {
  insertMiningAsteroid,
  recordScan,
  seedMiningStation,
  selectAsteroidUnits,
  type TestMiningStation,
} from '../test/miningFixtures.js'
import { holdAsteroidLock, releaseOnceBlocked } from '../test/rowLocks.js'
import { insertBuilding, setStationInventory, testConstruction } from '../test/stationFixtures.js'
import { createTestClock, TEST_CLOCK_START } from '../test/testClock.js'
import { clearTestDatabase } from '../test/testDatabase.js'
import { testGameCatalog, testGameConfig, testRigCargoUnits } from '../test/testGameConfig.js'
import {
  cancelWaitingTripForPlayer,
  recallMiningOperationForPlayer,
  startMiningOperationForPlayer,
} from './mining.service.js'
import {
  cancelWaitingBuildForPlayer,
  createStationBuildingForPlayer,
  getStationSnapshotForPlayer,
  upgradeStationBuildingForPlayer,
} from './station.service.js'

/**
 * The queues of a VIP over the stored rows and the wake events. `station/commands` in the domain
 * tests the rules one by one.
 */

const runDbTests = process.env.RUN_DB_TESTS === '1'
const START_MS = TEST_CLOCK_START.getTime()
/** Pays for every order of this file and fits the storage. */
const FUNDS = { metals: 2_000, conductors: 2_000, carbon_materials: 2_000, water: 1_000 }
const DOCKS_WITH_TWO_RIGS = 3

type Services = ReturnType<typeof createTestServices>

async function expectInvariants(): Promise<void> {
  expectNoViolations([
    ...(await queueViolations()),
    ...(await netWorthViolations(testGameConfig.netWorthValuation)),
  ])
}

/** With storage and funds, and VIP for one minute, so that what waits outlives it. */
async function seedVip(x: number, y: number): Promise<TestMiningStation> {
  const station = await seedMiningStation(x, y)
  await insertBuilding(station.stationId, 'storage', 3, 10)
  await setStationInventory(station.stationId, FUNDS)
  await db
    .update(stations)
    .set({ vipUntil: new Date(START_MS + 60_000) })
    .where(eq(stations.id, station.stationId))
  return station
}

async function read(services: Services, station: TestMiningStation) {
  const snapshot = await getStationSnapshotForPlayer(services, station.playerId)
  if (!snapshot) {
    throw new Error('the seeded station is gone')
  }
  return snapshot
}

async function scannedAsteroid(
  station: TestMiningStation,
  x: number,
  y: number,
  units?: number,
): Promise<string> {
  const id = await insertMiningAsteroid(x, y, units)
  await recordScan(station.stationId, id)
  return id
}

/** Plays the wake events one by one, each at its due time, until `untilMs`. */
async function playAway(
  services: Services,
  clock: ReturnType<typeof createTestClock>,
  station: TestMiningStation,
  untilMs: number,
): Promise<StationSnapshotResponse> {
  for (;;) {
    const { next_change_at: next } = await read(services, station)
    if (next === null || Date.parse(next) > untilMs) {
      clock.set(new Date(untilMs))
      await runDueEvents(services)
      return read(services, station)
    }
    clock.set(new Date(next))
    await runDueEvents(services)
    await expectInvariants()
  }
}

describe.runIf(runDbTests)('construction queue', () => {
  async function queueThree(services: Services, station: TestMiningStation) {
    const { playerId } = station
    await createStationBuildingForPlayer(services, playerId, {
      buildingType: 'radiators',
      slotIndex: 4,
    })
    await createStationBuildingForPlayer(services, playerId, {
      buildingType: 'scanner_survey',
      slotIndex: 5,
    })
    const [scanner] = (await read(services, station)).construction_queue.jobs
    return upgradeStationBuildingForPlayer(services, playerId, {
      buildingId: scanner?.building_id ?? '',
    })
  }

  it('starts each job at the instant the one before it ends while the player is away', async () => {
    await clearTestDatabase()
    const clock = createTestClock()
    const services = createTestServices({ clock })
    const station = await seedVip(0, 0)

    const queued = await queueThree(services, station)
    await expectInvariants()
    const [scanner1, scanner2] = queued.construction_queue.jobs
    expect([scanner1?.level, scanner2?.level]).toEqual([1, 2])
    await expect(
      createStationBuildingForPlayer(services, station.playerId, {
        buildingType: 'life_support',
        slotIndex: 6,
      }),
    ).rejects.toMatchObject({ code: 'construction_queue_full' })

    const { build_speed_multiplier: vipSpeed } = testGameCatalog.config.shop.vip
    const radiatorsEnd = START_MS + testConstruction('radiators', 1, vipSpeed).durationMs
    const scannerEnd = radiatorsEnd + testConstruction('scanner_survey', 1).durationMs
    // The event runs late, and the job still starts on time.
    clock.set(new Date(radiatorsEnd + 40_000))
    await runDueEvents(services)
    const [running] = await db
      .select()
      .from(stationBuildings)
      .where(eq(stationBuildings.id, scanner1?.building_id ?? ''))
    expect(running).toMatchObject({
      level: 0,
      status: 'constructing',
      upgradeStartedAt: new Date(radiatorsEnd),
      finishAt: new Date(scannerEnd),
    })
    await expectInvariants()

    const done = await playAway(
      services,
      clock,
      station,
      scannerEnd + testConstruction('scanner_survey', 2).durationMs,
    )
    expect(done.construction_queue).toEqual({ capacity: 0, jobs: [] })
    expect(done.buildings.find(({ slot_index: slot }) => slot === 5)).toMatchObject({
      level: 2,
      status: 'idle',
    })
  })

  it('gives the same station when one read settles the whole absence', async () => {
    const absence = 24 * 3_600_000
    const results: unknown[] = []
    for (const away of [true, false]) {
      await clearTestDatabase()
      const clock = createTestClock()
      const services = createTestServices({ clock })
      const station = await seedVip(0, 0)
      await queueThree(services, station)
      if (!away) {
        clock.advance(absence)
      }
      const { buildings, inventory, construction_queue } = away
        ? await playAway(services, clock, station, START_MS + absence)
        : await read(services, station)
      results.push({
        inventory,
        construction_queue,
        buildings: buildings.map(({ building_type, level, status }) => [
          building_type,
          level,
          status,
        ]),
      })
    }
    expect(results[0]).toEqual(results[1])
  })

  it('refunds a cancelled job in full', async () => {
    await clearTestDatabase()
    const services = createTestServices({ clock: createTestClock() })
    const station = await seedVip(0, 0)
    const { playerId } = station
    const before = await createStationBuildingForPlayer(services, playerId, {
      buildingType: 'radiators',
      slotIndex: 4,
    })
    const queued = await createStationBuildingForPlayer(services, playerId, {
      buildingType: 'life_support',
      slotIndex: 5,
    })
    expect(queued.inventory).not.toEqual(before.inventory)

    const cancelled = await cancelWaitingBuildForPlayer(
      services,
      playerId,
      queued.construction_queue.jobs[0]?.id ?? '',
    )
    expect(cancelled).toEqual(before)
    await expectInvariants()
  })
})

describe.runIf(runDbTests)('mining queue', () => {
  it('launches the trip at the instant the rig is home, and reserves its units then', async () => {
    await clearTestDatabase()
    const clock = createTestClock()
    const services = createTestServices({ clock })
    const station = await seedVip(0, 0)
    const { playerId } = station
    const near = await scannedAsteroid(station, 60, 0)
    // One rig load, so the launch empties it.
    const next = await scannedAsteroid(station, 90, 0, testRigCargoUnits())
    await startMiningOperationForPlayer(services, playerId, { asteroidId: near })
    const queued = await startMiningOperationForPlayer(services, playerId, { asteroidId: next })
    expect(queued.mining_queue.trips.map((trip) => trip.asteroid_id)).toEqual([next])
    expect((await selectAsteroidUnits(next)).remainingUnits).toBe(testRigCargoUnits())
    await expect(
      startMiningOperationForPlayer(services, playerId, { asteroidId: near }),
    ).rejects.toMatchObject({ code: 'no_available_mining_rig' })

    const launched = await playAwayUntilLaunch(services, clock, station, next)
    // The clock stands at the return of the first rig, where the wake event was due.
    expect(launched).toMatchObject({
      id: queued.mining_queue.trips[0]?.id,
      phase_started_at: clock.now().toISOString(),
    })
    expect(await selectAsteroidUnits(next)).toEqual({ remainingUnits: 0, isDepleted: true })
    expect((await read(services, station)).mining_queue).toEqual({ capacity: 0, trips: [] })
  })

  async function playAwayUntilLaunch(
    services: Services,
    clock: ReturnType<typeof createTestClock>,
    station: TestMiningStation,
    asteroidId: string,
  ) {
    for (;;) {
      const snapshot = await read(services, station)
      const launched = snapshot.active_mining_operations.find(
        (operation) => operation.asteroid_id === asteroidId,
      )
      if (launched) {
        return launched
      }
      if (snapshot.next_change_at === null) {
        throw new Error('the trip never started')
      }
      clock.set(new Date(snapshot.next_change_at))
      await runDueEvents(services)
      await expectInvariants()
    }
  }

  it('drops a trip whose asteroid is exhausted, with the reason in the journal', async () => {
    await clearTestDatabase()
    const clock = createTestClock()
    const services = createTestServices({ clock })
    const station = await seedVip(0, 0)
    const near = await scannedAsteroid(station, 60, 0)
    const next = await scannedAsteroid(station, 90, 0)
    await startMiningOperationForPlayer(services, station.playerId, { asteroidId: near })
    await startMiningOperationForPlayer(services, station.playerId, { asteroidId: next })
    await db
      .update(asteroid)
      .set({ remainingUnits: 0, isDepleted: true })
      .where(eq(asteroid.id, next))

    const later = await playAway(services, clock, station, START_MS + 3_600_000)
    expect(later.mining_queue.trips).toEqual([])
    expect(later.active_mining_operations).toEqual([])
    const dropped = await db
      .select()
      .from(playerJournalEntries)
      .where(eq(playerJournalEntries.eventType, 'station.mining.trip.dropped.v1'))
    expect(dropped).toHaveLength(1)
    expect(dropped[0]).toMatchObject({
      importance: 'warning',
      metadataJson: { asteroid_id: next, reason: 'asteroid_exhausted' },
    })
  })

  it('launches the waiting trip when an instant recall frees the rig', async () => {
    await clearTestDatabase()
    const services = createTestServices({ clock: createTestClock() })
    const station = await seedVip(0, 0)
    const { playerId } = station
    const near = await scannedAsteroid(station, 60, 0)
    const next = await scannedAsteroid(station, 90, 0)
    const [first] = (await startMiningOperationForPlayer(services, playerId, { asteroidId: near }))
      .active_mining_operations
    await startMiningOperationForPlayer(services, playerId, { asteroidId: next })

    const recalled = await recallMiningOperationForPlayer(services, playerId, {
      operationId: first?.id ?? '',
    })
    expect(recalled.active_mining_operations.map(({ asteroid_id: id }) => id)).toEqual([next])
    expect((await selectAsteroidUnits(near)).remainingUnits).toBe(1_000)
    expect((await selectAsteroidUnits(next)).remainingUnits).toBe(1_000 - testRigCargoUnits())
    await expectInvariants()
  })

  it('cancels a waiting trip, which moved no units', async () => {
    await clearTestDatabase()
    const services = createTestServices({ clock: createTestClock() })
    const station = await seedVip(0, 0)
    const { playerId } = station
    const near = await scannedAsteroid(station, 60, 0)
    const before = await startMiningOperationForPlayer(services, playerId, { asteroidId: near })
    const queued = await startMiningOperationForPlayer(services, playerId, { asteroidId: near })

    const cancelled = await cancelWaitingTripForPlayer(
      services,
      playerId,
      queued.mining_queue.trips[0]?.id ?? '',
    )
    expect(cancelled).toEqual(before)
  })

  it('lets two stations launch at the same two asteroids at once, in opposite order', async () => {
    await clearTestDatabase()
    const clock = createTestClock()
    const services = createTestServices({ clock })
    const left = await seedVip(0, 0)
    const right = await seedVip(400, 0)
    const targets = [await insertMiningAsteroid(200, 0), await insertMiningAsteroid(200, 10)]
    const [low, high] = targets.sort()
    if (low === undefined || high === undefined) {
      throw new Error('two asteroids were inserted')
    }
    for (const [station, order] of [
      [left, [low, high]],
      [right, [high, low]],
    ] as const) {
      await db
        .update(stationBuildings)
        .set({ level: DOCKS_WITH_TWO_RIGS })
        .where(eq(stationBuildings.id, station.docksBuildingId))
      const x = station === left ? 0 : 400
      for (const y of [60, -60]) {
        const asteroidId = await scannedAsteroid(station, x, y)
        await startMiningOperationForPlayer(services, station.playerId, { asteroidId })
      }
      for (const asteroidId of order) {
        await recordScan(station.stationId, asteroidId)
        await startMiningOperationForPlayer(services, station.playerId, { asteroidId })
      }
    }

    clock.advance(12 * 3_600_000)
    const held = await holdAsteroidLock(low)
    const settles = Promise.all([left, right].map((station) => read(services, station)))
    await releaseOnceBlocked(held, 2)
    for (const snapshot of await settles) {
      expect(snapshot.mining_queue.trips).toEqual([])
    }
    // One rig mines each asteroid, and the other one turns back.
    const cargo = testRigCargoUnits(DOCKS_WITH_TWO_RIGS)
    for (const id of [low, high]) {
      expect((await selectAsteroidUnits(id)).remainingUnits).toBe(1_000 - cargo)
    }
    await expectInvariants()
  })
})
