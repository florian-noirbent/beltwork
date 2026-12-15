import { and, asc, eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { STATION_WAKE_EVENT_TYPE } from '../application/ports/station-wake-schedule.js'
import { db, pool } from '../db/client.js'
import {
  asteroid,
  domainEvents,
  miningOperations,
  playerJournalEntries,
  players,
  stationBuildings,
  stations,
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
import {
  createSessionForPlayer,
  revokeSessionAndDeleteEphemeralGuestIfNeeded,
} from './session.service.js'
import { getStationSnapshotForPlayer, upgradeStationBuildingForPlayer } from './station.service.js'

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
 * The game's handler registry, with the handler of `eventType` wrapped so that `beforeHandle` runs
 * first, inside the handler's transaction, after the processor took the station lock and claimed
 * the row.
 */
function registryWithHook(
  eventType: string,
  beforeHandle: (context: StationDomainEventContext<AppServices>) => Promise<void>,
): DomainEventHandlerRegistry<AppServices> {
  const registry = buildGameDomainEventHandlerRegistry()
  const handler = registry[eventType]
  if (handler?.scope !== 'station') {
    throw new Error(`no station-scoped handler registered for ${eventType}`)
  }

  return {
    ...registry,
    [eventType]: {
      scope: 'station',
      preparePayload(payloadJson) {
        const handle = handler.preparePayload(payloadJson)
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

/** `registryWithHook` for the rig-arrived handler. */
function registryWithArrivalHook(
  beforeHandle: (context: StationDomainEventContext<AppServices>) => Promise<void>,
): DomainEventHandlerRegistry<AppServices> {
  return registryWithHook(STATION_MINING_RIG_ARRIVED_EVENT_TYPE, beforeHandle)
}

/** Starts an upgrade of the station's docks at the clock time and returns its wake row. */
async function upgradeDocks(services: AppServices, station: TestStation) {
  await upgradeStationBuildingForPlayer(services, station.playerId, {
    buildingId: station.docksBuildingId,
  })
  const [wake] = await db
    .select({ id: domainEvents.id, dueAt: domainEvents.dueAt })
    .from(domainEvents)
    .where(
      and(
        eq(domainEvents.stationId, station.stationId),
        eq(domainEvents.eventType, STATION_WAKE_EVENT_TYPE),
      ),
    )
  if (!wake) {
    throw new Error('the upgrade scheduled no wake row')
  }
  return wake
}

async function selectDocksLevel(station: TestStation) {
  const [docks] = await db
    .select({ level: stationBuildings.level })
    .from(stationBuildings)
    .where(eq(stationBuildings.id, station.docksBuildingId))
  return docks?.level
}

async function selectUpgradeJournalTimes(stationId: string) {
  const rows = await db
    .select({ occurredAt: playerJournalEntries.occurredAt })
    .from(playerJournalEntries)
    .where(
      and(
        eq(playerJournalEntries.stationId, stationId),
        eq(playerJournalEntries.eventType, 'station.building.upgrade.finalize.v1'),
      ),
    )
  return rows.map((row) => row.occurredAt)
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
    'the deletion of a guest at logout takes the station lock first, so a settle that holds it and writes a journal entry of the player does not deadlock',
    async () => {
      await clearTestDatabase()
      const station = await seedMiningStation(0, 0)
      const services = createTestServices({ clock: newClock() })
      const sessionToken = await createSessionForPlayer(services, station.playerId)

      // Stands in for a settle between its station lock and its journal write.
      const settle = await beginHeldTransaction()
      let logout: ReturnType<typeof track<unknown>>
      try {
        await settle.query('select id from stations where id = $1 for no key update', [
          station.stationId,
        ])
        logout = track(revokeSessionAndDeleteEphemeralGuestIfNeeded(services, sessionToken))
        await waitUntilBlockedBy(settle.pid)
        expect(logout.state.settled).toBe(false)

        // The journal row references the player, so its insert needs the player's row. Had the
        // deletion locked that row before the station, this insert would wait for the deletion
        // while the deletion waits for the station: a deadlock, which PostgreSQL would abort.
        await settle.query(
          `insert into player_journal_entries
             (player_id, station_id, event_type, importance, description, occurred_at)
           values ($1, $2, 'station.wake.v1', 'info', 'Settled', $3)`,
          [station.playerId, station.stationId, TEST_CLOCK_START],
        )
      } finally {
        await settle.commit()
      }

      await logout.promise
      expect(await db.select({ id: players.id }).from(players)).toEqual([])
      expect(await db.select({ id: stations.id }).from(stations)).toEqual([])
      expect(await db.select({ id: playerJournalEntries.id }).from(playerJournalEntries)).toEqual(
        [],
      )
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
  it.runIf(runDbTests)(
    'a read waits for the worker processing the wake row of its station, then reads the settled station',
    async () => {
      await clearTestDatabase()
      const station = await seedMiningStation(0, 0)
      const clock = newClock()
      const services = createTestServices({ clock })
      const wake = await upgradeDocks(services, station)
      clock.set(wake.dueAt)

      const handlerEntered = createDeferred<number>()
      const handlerMayGo = createDeferred()
      const workerServices = createTestServices({
        clock,
        domainEventHandlers: registryWithHook(STATION_WAKE_EVENT_TYPE, async (context) => {
          handlerEntered.resolve(await backendPid(context.tx))
          await handlerMayGo.promise
        }),
      })

      // The worker holds the station lock and the claimed wake row; the read waits for the
      // station lock, which it asks for first, so it holds nothing the worker needs.
      const processing = processDueDomainEventById(workerServices, wake.id)
      let read: ReturnType<typeof track<unknown>> | undefined
      try {
        const workerPid = await handlerEntered.promise
        read = track(getStationSnapshotForPlayer(services, station.playerId))
        await waitUntilBlockedBy(workerPid)
        expect(read.state.settled).toBe(false)
      } finally {
        handlerMayGo.resolve()
      }

      expect(await processing).toBe('processed')
      await read?.promise
      expect(await selectDocksLevel(station)).toBe(2)
      expect(await selectUpgradeJournalTimes(station.stationId)).toEqual([wake.dueAt])
      expect(await selectQueuedEventTypes(station.stationId)).toEqual([])
    },
  )

  it.runIf(runDbTests)(
    'a worker waits for a read that settles its station and deletes the wake row, then skips it',
    async () => {
      await clearTestDatabase()
      const station = await seedMiningStation(0, 0)
      const clock = newClock()
      const services = createTestServices({ clock })
      const wake = await upgradeDocks(services, station)
      clock.set(wake.dueAt)
      const workerServices = createTestServices({ clock })

      // Hold the wake row so the read stops after it has taken the station lock and settled, at
      // the write of the wake row in step 5.
      const wakeHolder = await beginHeldTransaction()
      let read: Promise<unknown> | undefined
      let processing: Promise<string> | undefined
      try {
        await wakeHolder.query('select id from domain_events where id = $1 for update', [wake.id])
        read = getStationSnapshotForPlayer(services, station.playerId)
        const [readPid] = await waitUntilBlockedBy(wakeHolder.pid)
        if (readPid === undefined) {
          throw new Error('the read did not wait')
        }

        // The worker asks for the station lock and waits for the read, which holds it. It has
        // locked nothing yet, so the read can finish: no deadlock.
        processing = processDueDomainEventById(workerServices, wake.id)
        await waitUntilBlockedBy(readPid)
      } finally {
        await wakeHolder.commit()
      }

      await read
      expect(await processing).toBe('superseded')
      expect(await selectDocksLevel(station)).toBe(2)
      expect(await selectUpgradeJournalTimes(station.stationId)).toEqual([wake.dueAt])
      expect(await selectQueuedEventTypes(station.stationId)).toEqual([])
    },
  )

  it.runIf(runDbTests)(
    'a worker that reaches the wake row while a read is between its station lock and its wake write waits for the station, and neither deadlocks',
    async () => {
      await clearTestDatabase()
      const station = await seedMiningStation(0, 0)
      const clock = newClock()
      const services = createTestServices({ clock })
      const wake = await upgradeDocks(services, station)
      clock.set(wake.dueAt)
      const workerServices = createTestServices({ clock })

      // Pause the read in step 5, before it writes the wake row: it holds the station lock and
      // has not locked the wake row yet, so the row is free for a worker that would claim it
      // before the station lock.
      const readAtWakeWrite = createDeferred<number>()
      const readMayGo = createDeferred()
      const readServices = createTestServices({
        clock,
        stationWakeSchedule: {
          async schedule(tx, stationId, dueAt) {
            readAtWakeWrite.resolve(await backendPid(tx))
            await readMayGo.promise
            await services.stationWakeSchedule.schedule(tx, stationId, dueAt)
          },
        },
      })

      const read = getStationSnapshotForPlayer(readServices, station.playerId)
      let processing: Promise<string> | undefined
      try {
        const readPid = await readAtWakeWrite.promise
        // The worker asks for the station lock first and waits there, holding nothing. Had it
        // claimed the wake row first, the read's write of that row would now wait for the worker
        // while the worker waits for the read: a deadlock.
        processing = processDueDomainEventById(workerServices, wake.id)
        await waitUntilBlockedBy(readPid)
      } finally {
        readMayGo.resolve()
      }

      await read
      expect(await processing).toBe('superseded')
      expect(await selectDocksLevel(station)).toBe(2)
      expect(await selectUpgradeJournalTimes(station.stationId)).toEqual([wake.dueAt])
      expect(await selectQueuedEventTypes(station.stationId)).toEqual([])
    },
  )
})
