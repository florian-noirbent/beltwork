import type { StationSnapshotResponse } from '@beltwork/contracts'
import { and, asc, eq, notLike } from 'drizzle-orm'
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
import { recordScan } from '../../test/miningFixtures.js'
import { getSessionCookiePair } from '../../test/sessionCookie.js'
import { createTestClock, type TestClock } from '../../test/testClock.js'
import { clearTestDatabase } from '../../test/testDatabase.js'
import { buildTestServerWithServices } from '../../test/testServer.js'
import type { AppServices } from '../../types/api.js'
import { processDueDomainEventsOnce } from '../domain-events.service.js'
import {
  buildLaunchSupport,
  placeBuilding,
  readTestStationId,
  setStationInventory,
  TEST_UPGRADE_FUNDS,
  testConstruction,
} from '../../test/stationFixtures.js'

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

  await placeBuilding(app, cookie, 'mining_docks', 1)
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
  await recordScan(station.id, targetAsteroid.id)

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
 * The next queued event of a station: its wake row, due at the next phase end of the rig while
 * the trip lasts, which comes long before the reactor has burned the starting water.
 */
async function nextQueuedEvent(stationId: string) {
  const [event] = await db
    .select({ eventType: domainEvents.eventType, dueAt: domainEvents.dueAt })
    .from(domainEvents)
    .where(eq(domainEvents.stationId, stationId))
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

/**
 * The journal of the station without the constraint entries of roadmap item `P4-07`, which the
 * funds of these tests write by taking the station over its storage capacity.
 */
async function selectJournalTimeline(stationId: string) {
  return db
    .select({
      eventType: playerJournalEntries.eventType,
      occurredAt: playerJournalEntries.occurredAt,
    })
    .from(playerJournalEntries)
    .where(
      and(
        eq(playerJournalEntries.stationId, stationId),
        notLike(playerJournalEntries.eventType, 'station.constraint.%'),
      ),
    )
    .orderBy(asc(playerJournalEntries.occurredAt))
}

/**
 * Runs one mining operation from launch to return. Each queued event is processed as soon as it is
 * due, except the first, the station's wake at the arrival, which the worker reaches
 * `arrivalDelayMs` late. The clock never moves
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

  // The run stops once the rig is home: the wake left then is the reactor's dry instant.
  for (
    let event = await nextQueuedEvent(stationId);
    event && !(await selectOperation(operationId))?.completedAt;
    event = await nextQueuedEvent(stationId)
  ) {
    const isArrival = arrivalDueAt === null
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
      const stationId = await readTestStationId(app, cookie)
      const buildingId = await placeBuilding(app, cookie, 'storage', 1)
      await setStationInventory(stationId, TEST_UPGRADE_FUNDS)
      const upgradeResponse = await app.inject({
        method: 'PATCH',
        url: `/v1/station/buildings/${buildingId}`,
        headers: { cookie },
        payload: { action: 'upgrade' },
      })
      expect(upgradeResponse.statusCode).toBe(200)

      const upgradeDueAt = new Date(
        clock.now().getTime() + testConstruction('storage', 2).durationMs,
      )
      clock.set(new Date(upgradeDueAt.getTime() + TEN_MINUTES_MS))
      await processDueDomainEventsOnce(services)

      const [building] = await db
        .select({ level: stationBuildings.level, updatedAt: stationBuildings.updatedAt })
        .from(stationBuildings)
        .where(eq(stationBuildings.id, buildingId))
      expect(building).toEqual({ level: 2, updatedAt: upgradeDueAt })
      expect(await selectLastSimulatedAt(stationId)).toEqual(upgradeDueAt)
      expect(await selectJournalTimeline(stationId)).toEqual([
        { eventType: 'station.building.upgrade.finalize.v1', occurredAt: upgradeDueAt },
      ])
    },
  )
})
