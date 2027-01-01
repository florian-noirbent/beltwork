import { and, asc, eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { STATION_WAKE_EVENT_TYPE } from '../application/ports/station-wake-schedule.js'
import { asteroidOccupiedUntil } from '@beltwork/domain'
import { db } from '../db/client.js'
import { readAsteroidVisits } from '../infra/asteroid-visits.js'
import {
  domainEvents,
  miningOperations,
  playerJournalEntries,
  players,
  stationBuildings,
  stations,
} from '../db/schema.js'
import { createTestServices } from '../test/createTestServices.js'
import {
  insertMiningAsteroid as insertAsteroid,
  launchRig,
  recordScan,
  seedMiningStation,
  selectAsteroidUnits,
  type TestMiningStation,
} from '../test/miningFixtures.js'
import {
  backendPid,
  beginHeldTransaction,
  createDeferred,
  holdAsteroidLock,
  holdStationLock,
  waitUntilBlockedBy,
} from '../test/rowLocks.js'
import { insertBuilding, setStationInventory, TEST_UPGRADE_FUNDS } from '../test/stationFixtures.js'
import { createTestClock, TEST_CLOCK_START, type TestClock } from '../test/testClock.js'
import { clearTestDatabase } from '../test/testDatabase.js'
import type { AppServices } from '../types/api.js'
import { processDueDomainEventById } from './domain-events.service.js'
import { buildGameDomainEventHandlerRegistry } from './domain-events/game-domain-event-registry.js'
import type {
  StationDomainEventContext,
  DomainEventHandlerRegistry,
} from './domain-events/types.js'
import { recallMiningOperationForPlayer, startMiningOperationForPlayer } from './mining.service.js'
import {
  createSessionForPlayer,
  revokeSessionAndDeleteEphemeralGuestIfNeeded,
} from './session.service.js'
import { getStationSnapshotForPlayer, upgradeStationBuildingForPlayer } from './station.service.js'
import { testRigCargoUnits } from '../test/testGameConfig.js'

/**
 * Commands and event handlers of one station run strictly one after the other, those of different
 * stations in parallel, and the lock order leaves no room for a deadlock (ADR-0003, sections 4 and
 * 5).
 *
 * A test pauses a transaction at a chosen point and reads PostgreSQL's lock wait graph to prove
 * that the other one waits for it. Nothing sleeps for a fixed time.
 */

const runDbTests = process.env.RUN_DB_TESTS === '1'

type TestStation = TestMiningStation

/** A slot that `seedMiningStation` leaves free: it places the docks in 1 and the reactor in 2. */
const SCANNER_SLOT = 3

/**
 * `beforeHandle` runs first in the handler's transaction, after the processor took the station lock
 * and claimed the row.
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

/** For the wake handler, which brings a rig to its asteroid. */
function registryWithArrivalHook(
  beforeHandle: (context: StationDomainEventContext<AppServices>) => Promise<void>,
): DomainEventHandlerRegistry<AppServices> {
  return registryWithHook(STATION_WAKE_EVENT_TYPE, beforeHandle)
}

/** The scanner that the docks require and the resources of the cost. */
async function prepareDocksUpgrade(station: TestStation): Promise<void> {
  await insertBuilding(station.stationId, 'scanner_survey', SCANNER_SLOT)
  await setStationInventory(station.stationId, TEST_UPGRADE_FUNDS)
}

/** Returns the station's wake row. */
async function upgradeDocks(services: AppServices, station: TestStation) {
  await prepareDocksUpgrade(station)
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
      quantityTarget: miningOperations.quantityTarget,
      returnReason: miningOperations.returnReason,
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
        eq(playerJournalEntries.eventType, 'station.mining.rig.arrived.v1'),
      ),
    )
  return rows.map((row) => (row.metadataJson as { outcome?: string }).outcome)
}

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
    'a recall waits for the wake that brings the rig to its asteroid, then recalls the mining rig',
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

      // The handler ran first and the rig started mining at the arrival time. The recall then
      // turned it around at the same instant.
      expect(await selectArrivalOutcomes(station.stationId)).toEqual(['started_mining'])
      expect(await selectOperation(operationId)).toMatchObject({
        status: 'returning',
        phaseStartedAt: arrival.dueAt,
        completedAt: null,
      })
      expect(await selectQueuedEventTypes(station.stationId)).toEqual([STATION_WAKE_EVENT_TYPE])
    },
  )

  it.runIf(runDbTests)(
    'a worker waits for a recall that deletes the wake row of its arrival, then skips it',
    async () => {
      await clearTestDatabase()
      const station = await seedMiningStation(0, 0)
      const asteroidId = await insertAsteroid(60, 0)
      const requestClock = newClock()
      const services = createTestServices({ clock: requestClock })
      const { operationId, arrival } = await launchRig(services, station, asteroidId)

      // The recall comes inside the window in which the rig is called back at once, so the station
      // has nothing left to wake for and its wake row is deleted. The worker reaches the wake at
      // its due time, on a clock of its own.
      requestClock.advance(5_000)
      expect(arrival.dueAt.getTime()).toBeGreaterThan(requestClock.now().getTime())
      const workerServices = createTestServices({ clock: createTestClock(arrival.dueAt) })

      // Hold the operation row so the recall stops after it has taken the station lock, when the
      // settle saves the recalled operation.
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
      await recordScan(station.stationId, asteroidId)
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
      expect(await selectQueuedEventTypes(station.stationId)).toEqual([STATION_WAKE_EVENT_TYPE])
    },
  )

  it.runIf(runDbTests)(
    'an upgrade waits for the station lock, then starts the upgrade',
    async () => {
      await clearTestDatabase()
      const station = await seedMiningStation(0, 0)
      const services = createTestServices({ clock: newClock() })
      await prepareDocksUpgrade(station)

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

        // The insert needs the player's row. Had the deletion locked that row before the station,
        // the two would wait for each other.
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
        await prepareDocksUpgrade(freeStation)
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
    'of two stations whose rigs reach the same asteroid at once, the first launched mines and the other turns back',
    async () => {
      await clearTestDatabase()
      const west = await seedMiningStation(0, 0)
      const east = await seedMiningStation(120, 0)
      const sharedAsteroidId = await insertAsteroid(60, 0)
      const clock = newClock()
      const services = createTestServices({ clock })
      const westRig = await launchRig(services, west, sharedAsteroidId)
      const unitsForWest = await selectAsteroidUnits(sharedAsteroidId)
      const eastRig = await launchRig(services, east, sharedAsteroidId)
      expect(eastRig.arrival.dueAt).toEqual(westRig.arrival.dueAt)
      clock.set(westRig.arrival.dueAt)

      // Both handlers hold their own station lock before either goes on, so they arrive together.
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
      // Both arrivals lock the asteroid, and whichever runs first, the outcome is the same (ADR-0017).
      // They were launched at the same instant, so the lower id wins.
      const westWins = westRig.operationId < eastRig.operationId
      const [winner, loser] = westWins ? [west, east] : [east, west]
      const [winnerRig, loserRig] = westWins ? [westRig, eastRig] : [eastRig, westRig]
      expect(await selectArrivalOutcomes(winner.stationId)).toEqual(['started_mining'])
      expect(await selectArrivalOutcomes(loser.stationId)).toEqual(['occupied_destination'])
      expect((await selectOperation(winnerRig.operationId))?.status).toBe('mining')
      expect(await selectOperation(loserRig.operationId)).toMatchObject({
        status: 'returning',
        returnReason: 'destination_occupied',
        quantityTarget: 0,
      })
      // Both reserve a full cargo, so what the loser gives back leaves what one launch left.
      expect(await selectAsteroidUnits(sharedAsteroidId)).toEqual(unitsForWest)
    },
  )

  it.runIf(runDbTests)(
    'turns a rig back although the station of the rig that came first is not settled yet',
    async () => {
      await clearTestDatabase()
      const west = await seedMiningStation(0, 0)
      const east = await seedMiningStation(120, 0)
      const sharedAsteroidId = await insertAsteroid(60, 0)
      const clock = newClock()
      const services = createTestServices({ clock })
      const westRig = await launchRig(services, west, sharedAsteroidId)
      clock.advance(1_000)
      const eastRig = await launchRig(services, east, sharedAsteroidId)
      clock.set(eastRig.arrival.dueAt)

      const occupiedUntil = async () => {
        const visits = await readAsteroidVisits(db, undefined)
        return asteroidOccupiedUntil(visits.get(sharedAsteroidId) ?? [], clock.now().getTime())
      }
      const expected = await occupiedUntil()
      expect(expected).toBeGreaterThan(clock.now().getTime())

      await processDueDomainEventById(services, eastRig.arrival.id)
      expect(await selectOperation(westRig.operationId)).toMatchObject({
        status: 'flying_to_destination',
      })
      expect(await selectArrivalOutcomes(east.stationId)).toEqual(['occupied_destination'])
      await processDueDomainEventById(services, westRig.arrival.id)
      expect(await selectArrivalOutcomes(west.stationId)).toEqual(['started_mining'])

      expect(await occupiedUntil()).toBe(expected)
      clock.set(new Date(expected!))
      expect(await occupiedUntil()).toBeNull()
    },
  )

  it.runIf(runDbTests)(
    'two stations that launch at the last units of one asteroid at once queue on it and share them',
    async () => {
      await clearTestDatabase()
      const west = await seedMiningStation(0, 0)
      const east = await seedMiningStation(120, 0)
      const clock = newClock()
      const services = createTestServices({ clock })
      const cargoUnits = testRigCargoUnits()
      // Enough for one full rig and 30 units more.
      const sharedAsteroidId = await insertAsteroid(60, 0, cargoUnits + 30)

      // A held asteroid lock makes both launches reach the asteroid before either reserves.
      const holder = await holdAsteroidLock(sharedAsteroidId)
      const launches = [
        launchRig(services, west, sharedAsteroidId),
        launchRig(services, east, sharedAsteroidId),
      ]
      try {
        expect(await waitUntilBlockedBy(holder.pid, 2)).toHaveLength(2)
      } finally {
        await holder.commit()
      }
      await Promise.all(launches)

      const reservations = await db
        .select({ quantityTarget: miningOperations.quantityTarget })
        .from(miningOperations)
      expect(reservations.map((row) => row.quantityTarget).sort((a, b) => a - b)).toEqual([
        30,
        cargoUnits,
      ])
      expect(await selectAsteroidUnits(sharedAsteroidId)).toEqual({
        remainingUnits: 0,
        isDepleted: true,
      })

      const late = await seedMiningStation(60, 60)
      await recordScan(late.stationId, sharedAsteroidId)
      await expect(
        startMiningOperationForPlayer(services, late.playerId, { asteroidId: sharedAsteroidId }),
      ).rejects.toMatchObject({ code: 'asteroid_exhausted' })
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

      // Pause the read before it writes the wake row: it holds the station lock and not the wake
      // row, which is free for a worker that would claim it before the station lock.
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
          scheduleNoLaterThan: () => Promise.reject(new Error('a read never calls it')),
        },
      })

      const read = getStationSnapshotForPlayer(readServices, station.playerId)
      let processing: Promise<string> | undefined
      try {
        const readPid = await readAtWakeWrite.promise
        // The worker waits for the station lock holding nothing. Had it claimed the wake row first,
        // the read and the worker would wait for each other.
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
