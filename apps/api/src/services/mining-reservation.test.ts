import type { StationSnapshotResponse } from '@beltwork/contracts'
import { allocateResourceBreakdown } from '@beltwork/domain'
import { and, asc, eq, isNull } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { db } from '../db/client.js'
import {
  domainEvents,
  miningOperations,
  playerJournalEntries,
  stationInventory,
} from '../db/schema.js'
import { createTestServices } from '../test/createTestServices.js'
import {
  insertMiningAsteroid,
  launchRig,
  seedMiningStation,
  selectAsteroidUnits,
} from '../test/miningFixtures.js'
import { asteroidCompositionForTemplate } from './mining-config.service.js'
import { testGameCatalog } from '../test/testGameConfig.js'
import { createTestClock, TEST_CLOCK_START, type TestClock } from '../test/testClock.js'
import { clearTestDatabase } from '../test/testDatabase.js'
import { getSessionCookiePair } from '../test/sessionCookie.js'
import { buildLaunchSupport } from '../test/stationFixtures.js'
import { buildTestServerWithServices } from '../test/testServer.js'
import type { AppServices } from '../types/api.js'
import { processDueDomainEventById, processDueDomainEventsOnce } from './domain-events.service.js'

/**
 * Acceptance tests of the haul fixed at launch (roadmap item `P5-08`, ADR-0010) against the
 * database: the outcome of a trip does not depend on when or in which order the worker handles
 * its events, and a recall gives the unmined units back to the asteroid exactly once. The domain's
 * property tests (`transitions.property.test.ts`) check the same rules over random sessions;
 * `station-lock.test.ts` checks two launches at one asteroid at once.
 */

const runDbTests = process.env.RUN_DB_TESTS === '1'

/** The pending events of the given stations, by due time. */
async function pendingEvents(stationIds: readonly string[]) {
  const rows = await db
    .select({ id: domainEvents.id, stationId: domainEvents.stationId, dueAt: domainEvents.dueAt })
    .from(domainEvents)
    .where(and(isNull(domainEvents.processedAt), isNull(domainEvents.failedAt)))
    .orderBy(asc(domainEvents.dueAt), asc(domainEvents.id))
  return rows.filter((row) => row.stationId !== null && stationIds.includes(row.stationId))
}

/**
 * The units of a list of inventory rows, water left out: the fusion reactor of a test station
 * burns water while the trip runs, so only the other resources count what a rig brought home.
 */
function unitsWithoutWater(rows: readonly { resourceKey: string; amount: number }[]): number {
  return rows.filter((row) => row.resourceKey !== 'water').reduce((sum, row) => sum + row.amount, 0)
}

/** The units of a `common_chondrite` cargo of the given size, water left out. */
function cargoUnitsWithoutWater(cargoUnits: number): number {
  const composition = asteroidCompositionForTemplate(testGameCatalog, 'common_chondrite')
  if (!composition) {
    throw new Error('missing_common_chondrite_composition')
  }
  return unitsWithoutWater(
    [...allocateResourceBreakdown(cargoUnits, composition)].map(([resourceKey, amount]) => ({
      resourceKey,
      amount,
    })),
  )
}

/** What a trip left at one station: its inventory, its journal and its operation's times. */
async function stationOutcome(stationId: string) {
  const inventory = await db
    .select({ resourceKey: stationInventory.resourceKey, amount: stationInventory.amount })
    .from(stationInventory)
    .where(eq(stationInventory.stationId, stationId))
    .orderBy(asc(stationInventory.resourceKey))
  const journal = await db
    .select({
      eventType: playerJournalEntries.eventType,
      description: playerJournalEntries.description,
      occurredAt: playerJournalEntries.occurredAt,
    })
    .from(playerJournalEntries)
    .where(eq(playerJournalEntries.stationId, stationId))
    .orderBy(asc(playerJournalEntries.occurredAt), asc(playerJournalEntries.eventType))
  const operations = await db
    .select({
      quantity: miningOperations.quantity,
      quantityTarget: miningOperations.quantityTarget,
      completedAt: miningOperations.completedAt,
    })
    .from(miningOperations)
    .where(eq(miningOperations.stationId, stationId))
  return { inventory, journal, operations }
}

/**
 * How the worker gets to the events: `onTime` handles each one at its due time, earliest first;
 * `lateReversed` starts a day late and handles the latest due event first each time, so the
 * stations' events interleave in the opposite order.
 */
type WorkerPace = 'onTime' | 'lateReversed'

async function drainEvents(
  services: AppServices,
  clock: TestClock,
  stationIds: readonly string[],
  pace: WorkerPace,
): Promise<void> {
  if (pace === 'lateReversed') {
    clock.set(new Date(TEST_CLOCK_START.getTime() + 86_400_000))
  }
  for (;;) {
    const events = await pendingEvents(stationIds)
    const next = pace === 'onTime' ? events[0] : events.at(-1)
    if (next === undefined) {
      return
    }
    if (pace === 'onTime' && next.dueAt > clock.now()) {
      clock.set(next.dueAt)
    }
    expect(await processDueDomainEventById(services, next.id)).toBe('processed')
  }
}

/**
 * Two stations at different distances launch at one asteroid that holds one full cargo and 150
 * units more, and the worker handles every event at the given pace.
 */
async function sharedAsteroidTrip(pace: WorkerPace) {
  await clearTestDatabase()
  const clock = createTestClock(TEST_CLOCK_START)
  const services = createTestServices({ clock })
  const near = await seedMiningStation(0, 0)
  const far = await seedMiningStation(400, 0)
  const asteroidId = await insertMiningAsteroid(60, 0, services.miningDockRig.cargoUnits + 150)

  await launchRig(services, near, asteroidId)
  await launchRig(services, far, asteroidId)
  await drainEvents(services, clock, [near.stationId, far.stationId], pace)

  return {
    near: await stationOutcome(near.stationId),
    far: await stationOutcome(far.stationId),
    asteroid: await selectAsteroidUnits(asteroidId),
  }
}

describe.runIf(runDbTests)('mining with the haul fixed at launch', () => {
  it('gives the same cargo, journal and times whatever the order and delay of the events', async () => {
    const onTime = await sharedAsteroidTrip('onTime')
    const lateReversed = await sharedAsteroidTrip('lateReversed')

    expect(lateReversed).toEqual(onTime)
    const cargoUnits = createTestServices().miningDockRig.cargoUnits
    const hauled = (outcome: typeof onTime.near) => outcome.operations[0]?.quantity
    expect([hauled(onTime.near), hauled(onTime.far)]).toEqual([cargoUnits, 150])
    const credited = (outcome: typeof onTime.near) => unitsWithoutWater(outcome.inventory)
    expect([credited(onTime.near), credited(onTime.far)]).toEqual([
      cargoUnitsWithoutWater(cargoUnits),
      cargoUnitsWithoutWater(150),
    ])
    expect(onTime.asteroid).toEqual({ remainingUnits: 0, isDepleted: true })
  })

  it('gives the unmined units back to the asteroid exactly once on a recall', async () => {
    await clearTestDatabase()
    const clock = createTestClock()
    const { app, services } = buildTestServerWithServices({ checkReadiness: async () => {}, clock })
    const startNow = await app.inject({ method: 'POST', url: '/v1/session/start-now' })
    const cookie = getSessionCookiePair(startNow.headers['set-cookie'])
    const station = (
      await app.inject({ method: 'GET', url: '/v1/station', headers: { cookie } })
    ).json<StationSnapshotResponse>()
    const build = await app.inject({
      method: 'POST',
      url: '/v1/station/buildings',
      headers: { cookie },
      payload: { building_type: 'mining_docks', slot_index: 1 },
    })
    expect(build.statusCode).toBe(200)
    await buildLaunchSupport(app, cookie)
    const asteroidId = await insertMiningAsteroid(station.x + 300, station.y + 400, 1_000)

    const launch = await app.inject({
      method: 'POST',
      url: '/v1/mining/operations',
      headers: { cookie },
      payload: { asteroid_id: asteroidId },
    })
    expect(launch.statusCode).toBe(200)
    const operation = launch.json<StationSnapshotResponse>().active_mining_operations[0]
    const cargoUnits = services.miningDockRig.cargoUnits
    expect(await selectAsteroidUnits(asteroidId)).toEqual({
      remainingUnits: 1_000 - cargoUnits,
      isDepleted: false,
    })

    // The rig arrives and mines for 30.5 seconds: 30 whole units at the test rig's speed.
    clock.set(new Date(operation.phase_finish_at!))
    await processDueDomainEventsOnce(services)
    const [mining] = await db
      .select({ phaseStartedAt: miningOperations.phaseStartedAt })
      .from(miningOperations)
      .where(eq(miningOperations.id, operation.id))
    const minedUnits = Math.floor((30_500 / 60_000) * services.miningDockRig.miningSpeedUnitsPerMin)
    clock.set(new Date(mining.phaseStartedAt.getTime() + 30_500))

    const recall = (key: string) =>
      app.inject({
        method: 'PATCH',
        url: `/v1/mining/operations/${operation.id}`,
        headers: { cookie, 'idempotency-key': key },
        payload: { action: 'recall' },
      })
    const first = await recall('recall-1')
    expect(first.statusCode).toBe(200)
    const afterRecall = { remainingUnits: 1_000 - minedUnits, isDepleted: false }
    expect(await selectAsteroidUnits(asteroidId)).toEqual(afterRecall)

    // A retry of the same request answers with the stored snapshot and releases nothing more.
    const retry = await recall('recall-1')
    expect(retry.statusCode).toBe(200)
    expect(retry.json()).toEqual(first.json())
    expect(await selectAsteroidUnits(asteroidId)).toEqual(afterRecall)

    // A second recall is refused: the rig is flying home and holds only what it mined.
    const second = await recall('recall-2')
    expect(second.statusCode).toBe(409)
    expect(second.json()).toEqual({ error: 'operation_not_recallable' })

    // The completion event the recall cut short is dropped, and the rig brings its units home.
    const creditedBefore = (await stationOutcome(station.id)).inventory
    clock.set(new Date(clock.now().getTime() + 86_400_000))
    await processDueDomainEventsOnce(services)
    await processDueDomainEventsOnce(services)
    const outcome = await stationOutcome(station.id)
    expect(unitsWithoutWater(outcome.inventory) - unitsWithoutWater(creditedBefore)).toBe(
      cargoUnitsWithoutWater(minedUnits),
    )
    expect(outcome.operations).toMatchObject([{ quantity: minedUnits, quantityTarget: minedUnits }])
    expect(outcome.operations[0]?.completedAt).not.toBeNull()
    expect(await selectAsteroidUnits(asteroidId)).toEqual(afterRecall)
    expect(await pendingEvents([station.id])).toEqual([])

    await app.close()
  })
})
