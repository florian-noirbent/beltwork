import { and, asc, eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { STATION_WAKE_EVENT_TYPE } from '../application/ports/station-wake-schedule.js'
import { db, pool } from '../db/client.js'
import {
  asteroid,
  domainEvents,
  miningOperations,
  playerJournalEntries,
  stationBuildings,
} from '../db/schema.js'
import { createTestServices } from '../test/createTestServices.js'
import {
  backendPid,
  beginHeldTransaction,
  createDeferred,
  holdStationLock,
  waitUntilBlockedBy,
} from '../test/rowLocks.js'
import { createTestClock, TEST_CLOCK_START, type TestClock } from '../test/testClock.js'
import { clearTestDatabase } from '../test/testDatabase.js'
import type { AppServices } from '../types/api.js'
import { processDueDomainEventById } from './domain-events.service.js'
import { buildGameDomainEventHandlerRegistry } from './domain-events/game-domain-event-registry.js'
import type {
  StationDomainEventContext,
  DomainEventHandlerRegistry,
} from './domain-events/types.js'
import {
  recallMiningOperationForPlayer,
  startMiningOperationForPlayer,
  STATION_MINING_RIG_ARRIVED_EVENT_TYPE,
} from './mining.service.js'
import { upgradeStationBuildingForPlayer } from './station.service.js'

/**
 * Concurrency acceptance tests of the station lock (roadmap item P1-05, ADR-0003 sections 4 and
 * 5): commands and event handlers of one station run strictly one after the other, those of
 * different stations run in parallel, and the lock order leaves no room for a deadlock.
 *
 * A test pauses a transaction at a chosen point (a handler wrapped to wait for a signal, or a
 * held row lock) and then reads PostgreSQL's lock wait graph to prove that the other transaction
 * waits for it. Nothing sleeps for a fixed time.
 */

const runDbTests = process.env.RUN_DB_TESTS === '1'

type TestStation = {
  playerId: string
  stationId: string
  docksBuildingId: string
}

let stationCounter = 0

/**
 * Inserts a player and a station with mining docks at level 1 (one rig), simulated up to
 * `TEST_CLOCK_START`.
 */
async function seedMiningStation(x: number, y: number): Promise<TestStation> {
  stationCounter += 1
  const suffix = String(stationCounter).padStart(12, '0')
  const playerId = `00000000-0000-0000-0001-${suffix}`
  const stationId = `00000000-0000-0000-0002-${suffix}`
  await pool.query(
    `insert into players (id, display_name, auth_type) values ($1, 'Lock', 'guest')`,
    [playerId],
  )
  await pool.query(
    `insert into stations (id, player_id, x, y, spawned_at, last_simulated_at)
     values ($1, $2, $3, $4, $5, $5)`,
    [stationId, playerId, x, y, TEST_CLOCK_START],
  )
  const [docks] = await db
    .insert(stationBuildings)
    .values({ stationId, slotIndex: 1, buildingType: 'mining_docks', level: 1 })
    .returning({ id: stationBuildings.id })
  return { playerId, stationId, docksBuildingId: docks.id }
}

async function insertAsteroid(x: number, y: number): Promise<string> {
  const [row] = await db
    .insert(asteroid)
    .values({
      templateId: 'common_chondrite',
      x,
      y,
      remainingUnits: 1_000,
      seed: `station-lock-${x}-${y}`,
      isDepleted: false,
    })
    .returning({ id: asteroid.id })
  return row.id
}

/** Launches the station's rig and returns the operation and its queued arrival event. */
async function launchRig(services: AppServices, station: TestStation, asteroidId: string) {
  const snapshot = await startMiningOperationForPlayer(services, station.playerId, { asteroidId })
  const operationId = snapshot.active_mining_operations[0]?.id
  if (!operationId) {
    throw new Error('launch created no operation')
  }
  const [arrival] = await db
    .select({ id: domainEvents.id, dueAt: domainEvents.dueAt })
    .from(domainEvents)
    .where(
      and(
        eq(domainEvents.stationId, station.stationId),
        eq(domainEvents.eventType, STATION_MINING_RIG_ARRIVED_EVENT_TYPE),
      ),
    )
  if (!arrival) {
    throw new Error('launch queued no arrival event')
  }
  return { operationId, arrival }
}

/**
 * The game's handler registry, with the rig-arrived handler wrapped so that `beforeHandle` runs
 * first, inside the handler's transaction, after the processor took the station lock.
 */
function registryWithArrivalHook(
  beforeHandle: (context: StationDomainEventContext<AppServices>) => Promise<void>,
): DomainEventHandlerRegistry<AppServices> {
  const registry = buildGameDomainEventHandlerRegistry()
  const arrivalHandler = registry[STATION_MINING_RIG_ARRIVED_EVENT_TYPE]
  if (arrivalHandler?.scope !== 'station') {
    throw new Error('no station-scoped rig-arrived handler registered')
  }

  return {
    ...registry,
    [STATION_MINING_RIG_ARRIVED_EVENT_TYPE]: {
      scope: 'station',
      preparePayload(payloadJson) {
        const handle = arrivalHandler.preparePayload(payloadJson)
        if (!handle) {
          return null
        }
        return async (context) => {
          await beforeHandle(context)
          await handle(context)
        }
      },
    },
  }
}

async function selectOperation(operationId: string) {
  const [operation] = await db
    .select({
      status: miningOperations.status,
      phaseStartedAt: miningOperations.phaseStartedAt,
      completedAt: miningOperations.completedAt,
    })
    .from(miningOperations)
    .where(eq(miningOperations.id, operationId))
  return operation
}

async function selectQueuedEventTypes(stationId: string) {
  const rows = await db
    .select({ eventType: domainEvents.eventType })
    .from(domainEvents)
    .where(eq(domainEvents.stationId, stationId))
    .orderBy(asc(domainEvents.dueAt))
  return rows.map((row) => row.eventType)
}

async function selectArrivalOutcomes(stationId: string) {
  const rows = await db
    .select({ metadataJson: playerJournalEntries.metadataJson })
    .from(playerJournalEntries)
    .where(
      and(
        eq(playerJournalEntries.stationId, stationId),
        eq(playerJournalEntries.eventType, STATION_MINING_RIG_ARRIVED_EVENT_TYPE),
      ),
    )
  return rows.map((row) => (row.metadataJson as { outcome?: string }).outcome)
}

/** Records when a promise settles, so a test can check that work has not finished yet. */
function track<T>(promise: Promise<T>) {
  const state = { settled: false }
  const tracked = promise.finally(() => {
    state.settled = true
  })
  return { promise: tracked, state }
}

function newClock(): TestClock {
  return createTestClock(TEST_CLOCK_START)
}

describe('station lock', () => {
  it.runIf(runDbTests)(
    'a recall waits for the rig-arrived handler of its station, then recalls the mining rig',
    async () => {
      await clearTestDatabase()
      const station = await seedMiningStation(0, 0)
      const asteroidId = await insertAsteroid(60, 0)
      const clock = newClock()
      const services = createTestServices({ clock })
      const { operationId, arrival } = await launchRig(services, station, asteroidId)
      clock.set(arrival.dueAt)

      const handlerEntered = createDeferred<number>()
      const handlerMayGo = createDeferred()
      const workerServices = createTestServices({
        clock,
        domainEventHandlers: registryWithArrivalHook(async (context) => {
          handlerEntered.resolve(await backendPid(context.tx))
          await handlerMayGo.promise
        }),
      })

      const processing = processDueDomainEventById(workerServices, arrival.id)
      let recall: ReturnType<typeof track<unknown>> | undefined
      try {
        const workerPid = await handlerEntered.promise
        recall = track(recallMiningOperationForPlayer(services, station.playerId, { operationId }))
        await waitUntilBlockedBy(workerPid)
        expect(recall.state.settled).toBe(false)
      } finally {
        handlerMayGo.resolve()
      }

      expect(await processing).toBe('processed')
      await recall?.promise

      // The handler ran first: the rig started mining at the arrival time. The recall came after
      // it and turned the mining rig around at the same instant.
      expect(await selectArrivalOutcomes(station.stationId)).toEqual(['started_mining'])
      expect(await selectOperation(operationId)).toMatchObject({
        status: 'returning',
        phaseStartedAt: arrival.dueAt,
        completedAt: null,
      })
      expect(await selectQueuedEventTypes(station.stationId)).toEqual([
        'station.mining.rig.returned.v1',
        'station.mining.completed.v1',
      ])
    },
  )

  it.runIf(runDbTests)(
    'a worker waits for a recall that deletes its queued arrival event, then skips it',
    async () => {
      await clearTestDatabase()
      const station = await seedMiningStation(0, 0)
      const asteroidId = await insertAsteroid(60, 0)
      const requestClock = newClock()
      const services = createTestServices({ clock: requestClock })
      const { operationId, arrival } = await launchRig(services, station, asteroidId)

      // The recall comes 5 seconds after the launch, inside the window in which the rig is called
      // back at once and its arrival event is deleted. The worker reaches the arrival at its due
      // time, on a clock of its own.
      requestClock.advance(5_000)
      expect(arrival.dueAt.getTime()).toBeGreaterThan(requestClock.now().getTime())
      const workerServices = createTestServices({ clock: createTestClock(arrival.dueAt) })

      // Hold the operation row so the recall stops after it has taken the station lock.
      const operationHolder = await beginHeldTransaction()
      let recall: Promise<unknown> | undefined
      let processing: Promise<string> | undefined
      try {
        await operationHolder.query(
          'select id from mining_operations where id = $1 for no key update',
          [operationId],
        )
        recall = recallMiningOperationForPlayer(services, station.playerId, { operationId })
        const [recallPid] = await waitUntilBlockedBy(operationHolder.pid)
        if (recallPid === undefined) {
          throw new Error('the recall did not wait')
        }

        // The worker asks for the station lock and waits for the recall, which holds it. It has
        // locked nothing yet, so the recall can finish: no deadlock.
        processing = processDueDomainEventById(workerServices, arrival.id)
        await waitUntilBlockedBy(recallPid)
      } finally {
        await operationHolder.commit()
      }

      await recall
      expect(await processing).toBe('superseded')
      expect(await selectQueuedEventTypes(station.stationId)).toEqual([])
      expect(await selectArrivalOutcomes(station.stationId)).toEqual([])
      expect(await selectOperation(operationId)).toMatchObject({
        status: 'returning',
        completedAt: requestClock.now(),
      })
    },
  )

  it.runIf(runDbTests)(
    'a mining launch waits for the station lock, then launches the rig',
    async () => {
      await clearTestDatabase()
      const station = await seedMiningStation(0, 0)
      const asteroidId = await insertAsteroid(60, 0)
      const services = createTestServices({ clock: newClock() })

      const holder = await holdStationLock(station.stationId)
      let launch: ReturnType<typeof track<unknown>>
      try {
        launch = track(startMiningOperationForPlayer(services, station.playerId, { asteroidId }))
        await waitUntilBlockedBy(holder.pid)
        expect(launch.state.settled).toBe(false)
      } finally {
        await holder.commit()
      }

      await launch.promise
      expect(await selectQueuedEventTypes(station.stationId)).toEqual([
        STATION_MINING_RIG_ARRIVED_EVENT_TYPE,
      ])
    },
  )

  it.runIf(runDbTests)(
    'an upgrade waits for the station lock, then starts the upgrade',
    async () => {
      await clearTestDatabase()
      const station = await seedMiningStation(0, 0)
      const services = createTestServices({ clock: newClock() })

      const holder = await holdStationLock(station.stationId)
      let upgrade: ReturnType<typeof track<unknown>>
      try {
        upgrade = track(
          upgradeStationBuildingForPlayer(services, station.playerId, {
            buildingId: station.docksBuildingId,
          }),
        )
        await waitUntilBlockedBy(holder.pid)
        expect(upgrade.state.settled).toBe(false)
      } finally {
        await holder.commit()
      }

      await upgrade.promise
      expect(await selectQueuedEventTypes(station.stationId)).toEqual([STATION_WAKE_EVENT_TYPE])
    },
  )

  it.runIf(runDbTests)(
    'commands and events of another station run while a handler holds a station lock',
    async () => {
      await clearTestDatabase()
      const pausedStation = await seedMiningStation(0, 0)
      const freeStation = await seedMiningStation(500, 0)
      const pausedAsteroidId = await insertAsteroid(60, 0)
      const freeAsteroidId = await insertAsteroid(560, 0)
      const clock = newClock()
      const services = createTestServices({ clock })
      const paused = await launchRig(services, pausedStation, pausedAsteroidId)
      const free = await launchRig(services, freeStation, freeAsteroidId)
      expect(free.arrival.dueAt).toEqual(paused.arrival.dueAt)
      clock.set(paused.arrival.dueAt)

      const handlerEntered = createDeferred()
      const handlerMayGo = createDeferred()
      const workerServices = createTestServices({
        clock,
        domainEventHandlers: registryWithArrivalHook(async (context) => {
          if (context.stationId === pausedStation.stationId) {
            handlerEntered.resolve()
            await handlerMayGo.promise
          }
        }),
      })

      const pausedProcessing = track(processDueDomainEventById(workerServices, paused.arrival.id))
      try {
        await handlerEntered.promise

        expect(await processDueDomainEventById(workerServices, free.arrival.id)).toBe('processed')
        await upgradeStationBuildingForPlayer(services, freeStation.playerId, {
          buildingId: freeStation.docksBuildingId,
        })
        expect(pausedProcessing.state.settled).toBe(false)
      } finally {
        handlerMayGo.resolve()
      }

      expect(await pausedProcessing.promise).toBe('processed')
      expect(await selectOperation(free.operationId)).toMatchObject({ status: 'mining' })
      expect(await selectOperation(paused.operationId)).toMatchObject({ status: 'mining' })
    },
  )

  it.runIf(runDbTests)(
    'two stations whose rigs reach the same asteroid at once do not deadlock',
    async () => {
      await clearTestDatabase()
      const west = await seedMiningStation(0, 0)
      const east = await seedMiningStation(120, 0)
      const sharedAsteroidId = await insertAsteroid(60, 0)
      const clock = newClock()
      const services = createTestServices({ clock })
      const westRig = await launchRig(services, west, sharedAsteroidId)
      const eastRig = await launchRig(services, east, sharedAsteroidId)
      expect(eastRig.arrival.dueAt).toEqual(westRig.arrival.dueAt)
      clock.set(westRig.arrival.dueAt)

      // Both handlers hold their own station lock before either goes on, so they reach the
      // asteroid together.
      let entered = 0
      const bothEntered = createDeferred()
      const workerServices = createTestServices({
        clock,
        domainEventHandlers: registryWithArrivalHook(async () => {
          entered += 1
          if (entered === 2) {
            bothEntered.resolve()
          }
          await bothEntered.promise
        }),
      })

      const results = await Promise.all([
        processDueDomainEventById(workerServices, westRig.arrival.id),
        processDueDomainEventById(workerServices, eastRig.arrival.id),
      ])

      expect(results).toEqual(['processed', 'processed'])
      // The asteroid lock lets one rig start mining. The other waits for it, then sees the
      // asteroid taken and turns around.
      const outcomes = [
        ...(await selectArrivalOutcomes(west.stationId)),
        ...(await selectArrivalOutcomes(east.stationId)),
      ].sort()
      expect(outcomes).toEqual(['occupied_destination', 'started_mining'])
      const statuses = [
        (await selectOperation(westRig.operationId))?.status,
        (await selectOperation(eastRig.operationId))?.status,
      ].sort()
      expect(statuses).toEqual(['mining', 'returning'])
    },
  )
})
