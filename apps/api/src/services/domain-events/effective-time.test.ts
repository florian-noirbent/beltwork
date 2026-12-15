import type { StationSnapshotResponse } from '@beltwork/contracts'
import { and, asc, eq, ne } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { db } from '../../db/client.js'
import {
  asteroid,
  domainEvents,
  miningOperations,
  playerJournalEntries,
  stationBuildings,
  stations,
} from '../../db/schema.js'
import { getSessionCookiePair } from '../../test/sessionCookie.js'
import { createTestClock, type TestClock } from '../../test/testClock.js'
import { clearTestDatabase } from '../../test/testDatabase.js'
import { buildTestServerWithServices } from '../../test/testServer.js'
import type { AppServices } from '../../types/api.js'
import { processDueDomainEventsOnce } from '../domain-events.service.js'
import { STATION_MINING_RIG_ARRIVED_EVENT_TYPE } from '../mining.service.js'
import { BUILDING_UPGRADE_DURATION_MS } from '../station.service.js'
import { buildLaunchSupport } from '../../test/stationFixtures.js'
import { STATION_WAKE_EVENT_TYPE } from '../../application/ports/station-wake-schedule.js'

const TEN_MINUTES_MS = 10 * 60_000

type LaunchedOperation = {
  clock: TestClock
  services: AppServices
  stationId: string
  operationId: string
}

/**
 * Starts a guest session, builds mining docks and launches a rig at an asteroid some distance
 * away, all at the test clock's start.
 */
async function launchMiningOperation(): Promise<LaunchedOperation> {
  await clearTestDatabase()

  const clock = createTestClock()
  const { app, services } = buildTestServerWithServices({
    checkReadiness: () => Promise.resolve(),
    clock,
  })

  const startNowResponse = await app.inject({ method: 'POST', url: '/v1/session/start-now' })
  const cookie = getSessionCookiePair(startNowResponse.headers['set-cookie'])
  const station = (
    await app.inject({ method: 'GET', url: '/v1/station', headers: { cookie } })
  ).json<StationSnapshotResponse>()

  await app.inject({
    method: 'POST',
    url: '/v1/station/buildings',
    headers: { cookie },
    payload: { building_type: 'mining_docks', slot_index: 1 },
  })
  await buildLaunchSupport(app, cookie)

  const [targetAsteroid] = await db
    .insert(asteroid)
    .values({
      templateId: 'common_chondrite',
      x: station.x + 60,
      y: station.y,
      remainingUnits: 1_000,
      seed: 'effective-time-seed',
      isDepleted: false,
    })
    .returning({ id: asteroid.id })

  const launchResponse = await app.inject({
    method: 'POST',
    url: '/v1/mining/operations',
    headers: { cookie },
    payload: { asteroid_id: targetAsteroid.id },
  })
  expect(launchResponse.statusCode).toBe(200)
  const operationId = launchResponse.json<StationSnapshotResponse>().active_mining_operations[0].id

  return { clock, services, stationId: station.id, operationId }
}

/**
 * The next queued mining or building event of a station. The wake of the station is left out: its
 * reactor runs dry of water after the trip, and that wake is not part of what these tests follow.
 */
async function nextQueuedEvent(stationId: string) {
  const [event] = await db
    .select({ eventType: domainEvents.eventType, dueAt: domainEvents.dueAt })
    .from(domainEvents)
    .where(
      and(
        eq(domainEvents.stationId, stationId),
        ne(domainEvents.eventType, STATION_WAKE_EVENT_TYPE),
      ),
    )
    .orderBy(asc(domainEvents.dueAt))
    .limit(1)
  return event ?? null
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

async function selectLastSimulatedAt(stationId: string) {
  const [station] = await db
    .select({ lastSimulatedAt: stations.lastSimulatedAt })
    .from(stations)
    .where(eq(stations.id, stationId))
  return station?.lastSimulatedAt
}

async function selectJournalTimeline(stationId: string) {
  return db
    .select({
      eventType: playerJournalEntries.eventType,
      occurredAt: playerJournalEntries.occurredAt,
    })
    .from(playerJournalEntries)
    .where(eq(playerJournalEntries.stationId, stationId))
    .orderBy(asc(playerJournalEntries.occurredAt))
}

/**
 * Runs one mining operation from launch to return. Each queued event is processed as soon as it is
 * due, except the arrival, which the worker reaches `arrivalDelayMs` late. The clock never moves
 * back, so the events after a late arrival are processed late as well: the worker catches up.
 *
 * @param arrivalDelayMs How late the arrival event is processed.
 * @returns The instants the operation recorded.
 */
async function runOperation(arrivalDelayMs: number) {
  const { clock, services, stationId, operationId } = await launchMiningOperation()
  let arrivalDueAt: Date | null = null
  let arrivalProcessedAt: Date | null = null
  let miningStartedAt: Date | null = null

  for (
    let event = await nextQueuedEvent(stationId);
    event;
    event = await nextQueuedEvent(stationId)
  ) {
    const isArrival = event.eventType === STATION_MINING_RIG_ARRIVED_EVENT_TYPE
    const processAtMs = event.dueAt.getTime() + (isArrival ? arrivalDelayMs : 0)
    clock.set(new Date(Math.max(clock.now().getTime(), processAtMs)))
    await processDueDomainEventsOnce(services)

    if (isArrival) {
      arrivalDueAt = event.dueAt
      arrivalProcessedAt = clock.now()
      miningStartedAt = (await selectOperation(operationId))?.phaseStartedAt ?? null
    }
  }

  const operation = await selectOperation(operationId)
  return {
    arrivalDueAt,
    arrivalProcessedAt,
    miningStartedAt,
    completedAt: operation?.completedAt,
    lastSimulatedAt: await selectLastSimulatedAt(stationId),
    journal: await selectJournalTimeline(stationId),
  }
}

describe('effective event time', () => {
  it.runIf(process.env.RUN_DB_TESTS === '1')(
    'starts mining at the arrival due time and ends the operation at the same instant when the arrival is processed 10 minutes late',
    async () => {
      const onTime = await runOperation(0)
      const late = await runOperation(TEN_MINUTES_MS)

      if (!late.arrivalDueAt) {
        throw new Error('expected the late run to process an arrival event')
      }
      expect(late.arrivalProcessedAt).toEqual(
        new Date(late.arrivalDueAt.getTime() + TEN_MINUTES_MS),
      )
      expect(late.miningStartedAt).toEqual(late.arrivalDueAt)
      expect(late.miningStartedAt).toEqual(onTime.miningStartedAt)

      expect(onTime.completedAt).toBeInstanceOf(Date)
      expect(late.completedAt).toEqual(onTime.completedAt)
      expect(late.lastSimulatedAt).toEqual(onTime.completedAt)
      expect(late.journal).toEqual(onTime.journal)
      expect(late.journal.map((entry) => entry.eventType)).toEqual([
        'station.mining.rig.arrived.v1',
        'station.mining.rig.returned.v1',
      ])
    },
  )

  it.runIf(process.env.RUN_DB_TESTS === '1')(
    'does not move last_simulated_at back when a late event is processed',
    async () => {
      const { clock, services, stationId, operationId } = await launchMiningOperation()
      const arrival = await nextQueuedEvent(stationId)
      if (!arrival) {
        throw new Error('expected the queued arrival event')
      }

      // The station was already brought to a later instant before the worker reached the event.
      const settledAt = new Date(arrival.dueAt.getTime() + 5 * 60_000)
      await db
        .update(stations)
        .set({ lastSimulatedAt: settledAt })
        .where(eq(stations.id, stationId))

      clock.set(new Date(arrival.dueAt.getTime() + TEN_MINUTES_MS))
      await processDueDomainEventsOnce(services)

      expect(await selectLastSimulatedAt(stationId)).toEqual(settledAt)
      const operation = await selectOperation(operationId)
      expect(operation?.status).toBe('mining')
      expect(operation?.phaseStartedAt).toEqual(arrival.dueAt)
      expect(await selectJournalTimeline(stationId)).toEqual([
        { eventType: 'station.mining.rig.arrived.v1', occurredAt: arrival.dueAt },
      ])
    },
  )

  it.runIf(process.env.RUN_DB_TESTS === '1')(
    'moves last_simulated_at forward to the due time of the processed event',
    async () => {
      const { clock, services, stationId } = await launchMiningOperation()
      const arrival = await nextQueuedEvent(stationId)
      if (!arrival) {
        throw new Error('expected the queued arrival event')
      }

      clock.set(new Date(arrival.dueAt.getTime() + TEN_MINUTES_MS))
      await processDueDomainEventsOnce(services)

      expect(await selectLastSimulatedAt(stationId)).toEqual(arrival.dueAt)
    },
  )

  it.runIf(process.env.RUN_DB_TESTS === '1')(
    'dates a building upgrade finalized 10 minutes late at the upgrade due time',
    async () => {
      await clearTestDatabase()

      const clock = createTestClock()
      const { app, services } = buildTestServerWithServices({
        checkReadiness: () => Promise.resolve(),
        clock,
      })
      const startNowResponse = await app.inject({ method: 'POST', url: '/v1/session/start-now' })
      const cookie = getSessionCookiePair(startNowResponse.headers['set-cookie'])
      const buildResponse = await app.inject({
        method: 'POST',
        url: '/v1/station/buildings',
        headers: { cookie },
        payload: { building_type: 'storage', slot_index: 1 },
      })
      const station = buildResponse.json<StationSnapshotResponse>()
      const buildingId = station.buildings[0].id
      await app.inject({
        method: 'PATCH',
        url: `/v1/station/buildings/${buildingId}`,
        headers: { cookie },
        payload: { action: 'upgrade' },
      })

      const upgradeDueAt = new Date(clock.now().getTime() + BUILDING_UPGRADE_DURATION_MS)
      clock.set(new Date(upgradeDueAt.getTime() + TEN_MINUTES_MS))
      await processDueDomainEventsOnce(services)

      const [building] = await db
        .select({ level: stationBuildings.level, updatedAt: stationBuildings.updatedAt })
        .from(stationBuildings)
        .where(eq(stationBuildings.id, buildingId))
      expect(building).toEqual({ level: 2, updatedAt: upgradeDueAt })
      expect(await selectLastSimulatedAt(station.id)).toEqual(upgradeDueAt)
      expect(await selectJournalTimeline(station.id)).toEqual([
        { eventType: 'station.building.upgrade.finalize.v1', occurredAt: upgradeDueAt },
      ])
    },
  )
})
