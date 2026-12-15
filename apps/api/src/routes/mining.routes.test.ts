import { allocateResourceBreakdown } from '@beltwork/domain'
import { and, eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { db, pool } from '../db/client.js'
import { asteroid, miningOperations, scannedAsteroids, stations } from '../db/schema.js'
import { formatJournalResourceList } from '../application/catalog-names.js'
import { asteroidCompositionForTemplate } from '../services/mining-config.service.js'
import { testGameCatalog, testGameConfig } from '../test/testGameConfig.js'
import { processDueDomainEventsOnce } from '../services/domain-events.service.js'
import { IMMEDIATE_OUTBOUND_RECALL_WINDOW_MS } from '../services/mining.service.js'
import { createTestClock } from '../test/testClock.js'
import { buildTestServer, buildTestServerWithServices } from '../test/testServer.js'
import type { AuthenticatedSessionResponse, StationSnapshotResponse } from '@beltwork/contracts'
import { clearTestDatabase } from '../test/testDatabase.js'
import { getSessionCookiePair } from '../test/sessionCookie.js'
import { buildLaunchSupport } from '../test/stationFixtures.js'
import { STATION_WAKE_EVENT_TYPE } from '../application/ports/station-wake-schedule.js'

type JournalEntryRow = {
  importance: string
  description: string
  event_type: string
  metadata_json: unknown
}

async function selectJournalEntries(): Promise<JournalEntryRow[]> {
  const queryResult = await pool.query<JournalEntryRow>(
    `select importance, description, event_type, metadata_json
     from player_journal_entries
     order by occurred_at desc, id desc`,
  )
  return queryResult.rows
}

/**
 * The due times of the queued `station.wake.v1` rows. Mining ends its phases in the station
 * simulation (roadmap item `P5-09`), so a station's next phase end is the due time of its wake row.
 */
async function selectWakeDueTimes(): Promise<number[]> {
  const queryResult = await pool.query<{ due_at: Date }>(
    `select due_at from domain_events where event_type = 'station.wake.v1' order by due_at`,
  )
  return queryResult.rows.map((row) => row.due_at.getTime())
}

/**
 * The instant at which the reactor of the only station runs dry: its water and consumption
 * remainder burned at 50 millionths of a unit per millisecond from `last_simulated_at`.
 */
async function reactorDryAt(): Promise<number> {
  const queryResult = await pool.query<{ last_simulated_at: Date; fuel: string }>(
    `select s.last_simulated_at, (i.amount * 1000000 + i.consumption_remainder)::text as fuel
       from stations s join station_inventory i on i.station_id = s.id
      where i.resource_key = 'water'`,
  )
  const [row] = queryResult.rows
  if (!row) {
    throw new Error('the station has no water row')
  }
  return row.last_simulated_at.getTime() + Math.ceil(Number(row.fuel) / 50)
}

/** Counts the queued events of the three mining event types that nothing schedules any more. */
async function countOldMiningEvents(): Promise<number> {
  const queryResult = await pool.query<{ count: number }>(
    `select count(*)::integer as count from domain_events where event_type like 'station.mining.%'`,
  )
  return queryResult.rows[0]?.count ?? 0
}

describe('mining routes', () => {
  it('requires authentication for starting operation', async () => {
    const app = buildTestServer({
      checkReadiness: async () => {},
    })

    const response = await app.inject({
      method: 'POST',
      url: '/v1/mining/operations',
      payload: {
        asteroid_id: '00000000-0000-0000-0000-000000000000',
      },
    })

    expect(response.statusCode).toBe(401)
    expect(response.json()).toEqual({ error: 'unauthorized' })
  })

  it.runIf(process.env.RUN_DB_TESTS === '1')(
    'starts mining operation and schedules the station wake at the arrival',
    async () => {
      await clearTestDatabase()

      const app = buildTestServer({
        checkReadiness: async () => {},
      })

      const startNowResponse = await app.inject({
        method: 'POST',
        url: '/v1/session/start-now',
      })
      const cookiePair = getSessionCookiePair(startNowResponse.headers['set-cookie'])
      const bootstrapResponse = await app.inject({
        method: 'GET',
        url: '/v1/session/bootstrap',
        headers: {
          cookie: cookiePair,
        },
      })
      const playerId = bootstrapResponse.json<AuthenticatedSessionResponse>().profile.id

      const stationResponse = await app.inject({
        method: 'GET',
        url: '/v1/station',
        headers: { cookie: cookiePair },
      })
      const stationId = stationResponse.json<StationSnapshotResponse>().id

      const buildResponse = await app.inject({
        method: 'POST',
        url: '/v1/station/buildings',
        headers: { cookie: cookiePair },
        payload: {
          building_type: 'mining_docks',
          slot_index: 1,
        },
      })
      await buildLaunchSupport(app, cookiePair)
      expect(buildResponse.statusCode).toBe(200)

      // The asteroid sits next to the station, so the rig arrives long before the reactor burns the
      // starting water: the arrival is the station's next change whatever the spawn position.
      const [stationPosition] = await db
        .select({ x: stations.x, y: stations.y })
        .from(stations)
        .where(eq(stations.id, stationId))
      const [targetAsteroid] = await db
        .insert(asteroid)
        .values({
          templateId: 'common_chondrite',
          x: stationPosition.x + 30,
          y: stationPosition.y + 40,
          remainingUnits: 900,
          seed: 'mining-seed-1',
          isDepleted: false,
        })
        .returning({ id: asteroid.id })

      await db.insert(scannedAsteroids).values({
        playerId,
        asteroidId: targetAsteroid.id,
        remainingUnits: 850,
      })

      const startOperationResponse = await app.inject({
        method: 'POST',
        url: '/v1/mining/operations',
        headers: { cookie: cookiePair },
        payload: {
          asteroid_id: targetAsteroid.id,
        },
      })

      expect(startOperationResponse.statusCode).toBe(200)
      const payload = startOperationResponse.json<StationSnapshotResponse>()
      expect(payload.mining_rig_capacity).toBeGreaterThanOrEqual(1)
      expect(payload.active_mining_operations).toHaveLength(1)
      expect(payload.active_mining_operations[0]).toMatchObject({
        asteroid_id: targetAsteroid.id,
        status: 'flying_to_destination',
        return_origin_progress: null,
        quantity: 0,
      })

      // The launch reserves its haul at once and the player's scan, 850 before, sees what is left.
      const operation = payload.active_mining_operations[0]
      const reserved = Math.min(900, operation.cargo_capacity)
      expect(reserved).toBeGreaterThan(0)
      expect(operation).toMatchObject({
        quantity_target: reserved,
        asteroid_remaining_units_at_launch: 900 - reserved,
        estimated_asteroid_remaining_units: 900 - reserved,
      })
      const [asteroidAfterLaunch] = await db
        .select({ remainingUnits: asteroid.remainingUnits })
        .from(asteroid)
        .where(eq(asteroid.id, targetAsteroid.id))
      expect(asteroidAfterLaunch?.remainingUnits).toBe(900 - reserved)
      const [scanAfterLaunch] = await db
        .select({ remainingUnits: scannedAsteroids.remainingUnits })
        .from(scannedAsteroids)
        .where(
          and(
            eq(scannedAsteroids.playerId, playerId),
            eq(scannedAsteroids.asteroidId, targetAsteroid.id),
          ),
        )
      expect(scanAfterLaunch?.remainingUnits).toBe(900 - reserved)

      const wakeRows = await pool.query<{ due_at: Date }>(
        `select due_at from domain_events where station_id = $1 and event_type = 'station.wake.v1'`,
        [stationId],
      )
      expect(wakeRows.rows.map((row) => row.due_at.toISOString())).toEqual([
        operation.phase_finish_at,
      ])
      expect(await countOldMiningEvents()).toBe(0)
    },
  )

  it.runIf(process.env.RUN_DB_TESTS === '1')(
    'gives no rig while the mining docks are under construction',
    async () => {
      await clearTestDatabase()

      const clock = createTestClock()
      const { app } = buildTestServerWithServices({ checkReadiness: async () => {}, clock })
      const startNowResponse = await app.inject({ method: 'POST', url: '/v1/session/start-now' })
      const cookiePair = getSessionCookiePair(startNowResponse.headers['set-cookie'])
      const buildResponse = await app.inject({
        method: 'POST',
        url: '/v1/station/buildings',
        headers: { cookie: cookiePair },
        payload: { building_type: 'mining_docks', slot_index: 1 },
      })
      expect(buildResponse.statusCode).toBe(200)
      // No command constructs yet (roadmap item P2-03): the row is put under construction by hand.
      await pool.query(
        `update station_buildings
         set level = 0, status = 'constructing', upgrade_started_at = $1, finish_at = $2
         where building_type = 'mining_docks'`,
        [clock.now(), new Date(clock.now().getTime() + 600_000)],
      )
      const [targetAsteroid] = await db
        .insert(asteroid)
        .values({
          templateId: 'common_chondrite',
          x: 50,
          y: 80,
          remainingUnits: 900,
          seed: 'mining-seed-constructing',
          isDepleted: false,
        })
        .returning({ id: asteroid.id })

      const stationResponse = await app.inject({
        method: 'GET',
        url: '/v1/station',
        headers: { cookie: cookiePair },
      })
      const startOperationResponse = await app.inject({
        method: 'POST',
        url: '/v1/mining/operations',
        headers: { cookie: cookiePair },
        payload: { asteroid_id: targetAsteroid.id },
      })

      expect(stationResponse.json<StationSnapshotResponse>()).toMatchObject({
        mining_rig_capacity: 0,
        buildings: [{ building_type: 'mining_docks', level: 0, status: 'constructing' }],
      })
      expect(startOperationResponse.statusCode).toBe(409)
      expect(startOperationResponse.json()).toEqual({ error: 'no_available_mining_rig' })
    },
  )

  it.runIf(process.env.RUN_DB_TESTS === '1')(
    'writes an info journal entry when the rig arrives and starts mining',
    async () => {
      await clearTestDatabase()

      const clock = createTestClock()
      const { app, services } = buildTestServerWithServices({
        checkReadiness: async () => {},
        clock,
      })

      const startNowResponse = await app.inject({
        method: 'POST',
        url: '/v1/session/start-now',
      })
      const cookiePair = getSessionCookiePair(startNowResponse.headers['set-cookie'])

      const stationResponse = await app.inject({
        method: 'GET',
        url: '/v1/station',
        headers: { cookie: cookiePair },
      })
      const stationX = stationResponse.json<StationSnapshotResponse>().x
      const stationY = stationResponse.json<StationSnapshotResponse>().y

      await app.inject({
        method: 'POST',
        url: '/v1/station/buildings',
        headers: { cookie: cookiePair },
        payload: {
          building_type: 'mining_docks',
          slot_index: 1,
        },
      })
      await buildLaunchSupport(app, cookiePair)

      const [targetAsteroid] = await db
        .insert(asteroid)
        .values({
          templateId: 'common_chondrite',
          x: stationX,
          y: stationY,
          remainingUnits: 400,
          seed: 'journal-arrival-seed',
          isDepleted: false,
        })
        .returning({ id: asteroid.id })

      const startOperationResponse = await app.inject({
        method: 'POST',
        url: '/v1/mining/operations',
        headers: { cookie: cookiePair },
        payload: {
          asteroid_id: targetAsteroid.id,
        },
      })
      expect(startOperationResponse.statusCode).toBe(200)

      clock.advance(60_000)
      await processDueDomainEventsOnce(services)

      const journalEntries = await selectJournalEntries()
      expect(journalEntries[0]).toMatchObject({
        importance: 'info',
        event_type: 'station.mining.rig.arrived.v1',
        description: 'Mining rig arrived at destination',
      })
    },
  )

  it.runIf(process.env.RUN_DB_TESTS === '1')(
    'lets several stations mine one asteroid: shares sum to what was left, and a recall frees units',
    async () => {
      await clearTestDatabase()

      const clock = createTestClock()
      const { app, services } = buildTestServerWithServices({
        checkReadiness: async () => {},
        clock,
      })
      const cargoUnits = services.miningDockRig.cargoUnits

      /** A new guest with mining docks: the cookie of its session. */
      const newMiner = async () => {
        const startNowResponse = await app.inject({ method: 'POST', url: '/v1/session/start-now' })
        const cookie = getSessionCookiePair(startNowResponse.headers['set-cookie'])
        const buildResponse = await app.inject({
          method: 'POST',
          url: '/v1/station/buildings',
          headers: { cookie },
          payload: { building_type: 'mining_docks', slot_index: 1 },
        })
        expect(buildResponse.statusCode).toBe(200)
        await buildLaunchSupport(app, cookie)
        return cookie
      }
      const launch = (cookie: string, asteroidId: string) =>
        app.inject({
          method: 'POST',
          url: '/v1/mining/operations',
          headers: { cookie },
          payload: { asteroid_id: asteroidId },
        })

      const [targetAsteroid] = await db
        .insert(asteroid)
        .values({
          templateId: 'common_chondrite',
          x: 300,
          y: 300,
          remainingUnits: cargoUnits + 150,
          seed: 'shared-asteroid-seed',
          isDepleted: false,
        })
        .returning({ id: asteroid.id })

      const asteroidUnits = async () =>
        (
          await db
            .select({ remainingUnits: asteroid.remainingUnits, isDepleted: asteroid.isDepleted })
            .from(asteroid)
            .where(eq(asteroid.id, targetAsteroid.id))
        )[0]

      const first = await launch(await newMiner(), targetAsteroid.id)
      const secondMiner = await newMiner()
      const second = await launch(secondMiner, targetAsteroid.id)
      expect([first.statusCode, second.statusCode]).toEqual([200, 200])
      const haul = (response: typeof first) =>
        response.json<StationSnapshotResponse>().active_mining_operations[0]
      expect(haul(first)).toMatchObject({ quantity_target: cargoUnits })
      expect(haul(second)).toMatchObject({
        quantity_target: 150,
        asteroid_remaining_units_at_launch: 0,
      })

      expect(await asteroidUnits()).toEqual({ remainingUnits: 0, isDepleted: true })

      const thirdMiner = await newMiner()
      const refused = await launch(thirdMiner, targetAsteroid.id)
      expect(refused.statusCode).toBe(409)
      expect(refused.json()).toEqual({ error: 'asteroid_exhausted' })

      // The second rig is recalled at once: its haul goes back, and the asteroid is open again.
      const recall = await app.inject({
        method: 'PATCH',
        url: `/v1/mining/operations/${haul(second)?.id}`,
        headers: { cookie: secondMiner },
        payload: { action: 'recall' },
      })
      expect(recall.statusCode).toBe(200)
      expect(await asteroidUnits()).toEqual({ remainingUnits: 150, isDepleted: false })
      const third = await launch(thirdMiner, targetAsteroid.id)
      expect(third.statusCode).toBe(200)
      expect(haul(third)).toMatchObject({ quantity_target: 150 })

      // Both rigs reach the asteroid and mine: no rig turns back. Events left due by earlier
      // tests share the database, so the worker pass repeats until nothing is due.
      clock.advance(86_400_000)
      while ((await processDueDomainEventsOnce(services)) > 0) {
        // Drain every due event.
      }
      const arrivals = (await selectJournalEntries()).filter(
        (entry) => entry.event_type === 'station.mining.rig.arrived.v1',
      )
      expect(arrivals.map((entry) => entry.description)).toEqual([
        'Mining rig arrived at destination',
        'Mining rig arrived at destination',
      ])
    },
  )

  it.runIf(process.env.RUN_DB_TESTS === '1')(
    'brings the reserved haul home even when the asteroid is emptied after the launch',
    async () => {
      await clearTestDatabase()

      const clock = createTestClock()
      const { app, services } = buildTestServerWithServices({
        checkReadiness: async () => {},
        clock,
      })

      const startNowResponse = await app.inject({
        method: 'POST',
        url: '/v1/session/start-now',
      })
      const cookiePair = getSessionCookiePair(startNowResponse.headers['set-cookie'])

      await app.inject({
        method: 'POST',
        url: '/v1/station/buildings',
        headers: { cookie: cookiePair },
        payload: {
          building_type: 'mining_docks',
          slot_index: 1,
        },
      })
      await buildLaunchSupport(app, cookiePair)

      const stationResponse = await app.inject({
        method: 'GET',
        url: '/v1/station',
        headers: { cookie: cookiePair },
      })
      const stationX = stationResponse.json<StationSnapshotResponse>().x
      const stationY = stationResponse.json<StationSnapshotResponse>().y

      const [targetAsteroid] = await db
        .insert(asteroid)
        .values({
          templateId: 'common_chondrite',
          x: stationX + 100,
          y: stationY,
          remainingUnits: 80,
          seed: 'journal-depleted-seed',
          isDepleted: false,
        })
        .returning({ id: asteroid.id })

      const startOperationResponse = await app.inject({
        method: 'POST',
        url: '/v1/mining/operations',
        headers: { cookie: cookiePair },
        payload: {
          asteroid_id: targetAsteroid.id,
        },
      })
      expect(startOperationResponse.statusCode).toBe(200)

      // The launch took every unit, and whatever happens to the asteroid row afterwards does not
      // reach the rig: arrival and completion read only the operation.
      await db
        .update(asteroid)
        .set({ remainingUnits: 0, isDepleted: true })
        .where(eq(asteroid.id, targetAsteroid.id))

      for (let step = 0; step < 3; step += 1) {
        clock.advance(600_000)
        await processDueDomainEventsOnce(services)
      }

      const journalEntries = await selectJournalEntries()
      expect(journalEntries.map((entry) => entry.description)).toEqual([
        `Mining rig returned after depleting the asteroid with ${formatJournalResourceList(
          testGameCatalog,
          allocateResourceBreakdown(
            80,
            asteroidCompositionForTemplate(testGameCatalog, 'common_chondrite') ?? {},
          ),
        )}!`,
        'Mining rig arrived at destination',
      ])
    },
  )

  it.runIf(process.env.RUN_DB_TESTS === '1')(
    'recalls outbound operation within 10s and completes immediately with no wake left for it',
    async () => {
      await clearTestDatabase()

      const clock = createTestClock()
      const app = buildTestServer({
        checkReadiness: async () => {},
        clock,
      })

      const startNowResponse = await app.inject({
        method: 'POST',
        url: '/v1/session/start-now',
      })
      const cookiePair = getSessionCookiePair(startNowResponse.headers['set-cookie'])
      const bootstrapResponse = await app.inject({
        method: 'GET',
        url: '/v1/session/bootstrap',
        headers: {
          cookie: cookiePair,
        },
      })
      const playerId = bootstrapResponse.json<AuthenticatedSessionResponse>().profile.id

      const buildResponse = await app.inject({
        method: 'POST',
        url: '/v1/station/buildings',
        headers: { cookie: cookiePair },
        payload: {
          building_type: 'mining_docks',
          slot_index: 1,
        },
      })
      await buildLaunchSupport(app, cookiePair)
      expect(buildResponse.statusCode).toBe(200)

      const [targetAsteroid] = await db
        .insert(asteroid)
        .values({
          templateId: 'common_chondrite',
          x: 120,
          y: 140,
          remainingUnits: 600,
          seed: 'mining-seed-2',
          isDepleted: false,
        })
        .returning({ id: asteroid.id })

      await db.insert(scannedAsteroids).values({
        playerId,
        asteroidId: targetAsteroid.id,
        remainingUnits: 555,
      })

      const startOperationResponse = await app.inject({
        method: 'POST',
        url: '/v1/mining/operations',
        headers: { cookie: cookiePair },
        payload: {
          asteroid_id: targetAsteroid.id,
        },
      })
      expect(startOperationResponse.statusCode).toBe(200)
      const operationId =
        startOperationResponse.json<StationSnapshotResponse>().active_mining_operations[0].id
      const operationPhaseStartedAt =
        startOperationResponse.json<StationSnapshotResponse>().active_mining_operations[0]
          .phase_started_at

      const boundaryNow = new Date(
        Date.parse(operationPhaseStartedAt) + IMMEDIATE_OUTBOUND_RECALL_WINDOW_MS,
      )
      clock.set(boundaryNow)
      const recallResponse = await app.inject({
        method: 'PATCH',
        url: `/v1/mining/operations/${operationId}`,
        headers: { cookie: cookiePair },
        payload: {
          action: 'recall',
        },
      })

      expect(recallResponse.statusCode).toBe(200)
      expect(recallResponse.json<StationSnapshotResponse>().active_mining_operations).toHaveLength(
        0,
      )

      const [operationAfterRecall] = await db
        .select({
          status: miningOperations.status,
          quantity: miningOperations.quantity,
          completedAt: miningOperations.completedAt,
          dueAt: miningOperations.dueAt,
        })
        .from(miningOperations)
        .where(eq(miningOperations.id, operationId))
        .limit(1)
      expect(operationAfterRecall?.status).toBe('returning')
      expect(operationAfterRecall?.quantity).toBe(0)
      expect(operationAfterRecall?.completedAt).not.toBeNull()
      expect(operationAfterRecall?.dueAt).toBeNull()

      const [asteroidAfterRecall] = await db
        .select({
          remainingUnits: asteroid.remainingUnits,
        })
        .from(asteroid)
        .where(eq(asteroid.id, targetAsteroid.id))
        .limit(1)
      expect(asteroidAfterRecall?.remainingUnits).toBe(600)

      const [scanAfterRecall] = await db
        .select({
          remainingUnits: scannedAsteroids.remainingUnits,
        })
        .from(scannedAsteroids)
        .where(
          and(
            eq(scannedAsteroids.playerId, playerId),
            eq(scannedAsteroids.asteroidId, targetAsteroid.id),
          ),
        )
        .limit(1)
      // The launch reserved the cargo and the recall gave it back; the scan saw both.
      expect(scanAfterRecall?.remainingUnits).toBe(600)

      // No rig of the station is out any more: its wake row is due only when the reactor has burned
      // its water, at 50 millionths of a unit per millisecond (P4-03).
      expect(await selectWakeDueTimes()).toEqual([await reactorDryAt()])
      expect(await countOldMiningEvents()).toBe(0)

      const restartResponse = await app.inject({
        method: 'POST',
        url: '/v1/mining/operations',
        headers: { cookie: cookiePair },
        payload: {
          asteroid_id: targetAsteroid.id,
        },
      })
      expect(restartResponse.statusCode).toBe(200)
      expect(restartResponse.json<StationSnapshotResponse>().active_mining_operations).toHaveLength(
        1,
      )
    },
  )

  it.runIf(process.env.RUN_DB_TESTS === '1')(
    'recalls outbound operation after 10s and schedules return from elapsed outbound time',
    async () => {
      await clearTestDatabase()

      const clock = createTestClock()
      const app = buildTestServer({
        checkReadiness: async () => {},
        clock,
      })

      const startNowResponse = await app.inject({
        method: 'POST',
        url: '/v1/session/start-now',
      })
      const cookiePair = getSessionCookiePair(startNowResponse.headers['set-cookie'])

      const buildResponse = await app.inject({
        method: 'POST',
        url: '/v1/station/buildings',
        headers: { cookie: cookiePair },
        payload: {
          building_type: 'mining_docks',
          slot_index: 1,
        },
      })
      await buildLaunchSupport(app, cookiePair)
      expect(buildResponse.statusCode).toBe(200)

      const [targetAsteroid] = await db
        .insert(asteroid)
        .values({
          templateId: 'common_chondrite',
          x: 220,
          y: 260,
          remainingUnits: 900,
          seed: 'mining-seed-5',
          isDepleted: false,
        })
        .returning({ id: asteroid.id })

      const startOperationResponse = await app.inject({
        method: 'POST',
        url: '/v1/mining/operations',
        headers: { cookie: cookiePair },
        payload: {
          asteroid_id: targetAsteroid.id,
        },
      })
      expect(startOperationResponse.statusCode).toBe(200)
      const operationId =
        startOperationResponse.json<StationSnapshotResponse>().active_mining_operations[0].id

      const now = clock.now().getTime()
      const forcedPhaseStartedAt = new Date(now - IMMEDIATE_OUTBOUND_RECALL_WINDOW_MS - 5_000)
      const forcedPhaseFinishAt = new Date(now + 30_000)
      await db
        .update(miningOperations)
        .set({
          phaseStartedAt: forcedPhaseStartedAt,
          phaseFinishAt: forcedPhaseFinishAt,
          dueAt: forcedPhaseFinishAt,
        })
        .where(eq(miningOperations.id, operationId))

      const expectedElapsedMsBeforeRecall = now - forcedPhaseStartedAt.getTime()
      const recallResponse = await app.inject({
        method: 'PATCH',
        url: `/v1/mining/operations/${operationId}`,
        headers: { cookie: cookiePair },
        payload: {
          action: 'recall',
        },
      })

      expect(recallResponse.statusCode).toBe(200)
      expect(
        recallResponse.json<StationSnapshotResponse>().active_mining_operations[0],
      ).toMatchObject({
        id: operationId,
        status: 'returning',
        quantity: 0,
      })
      expect(
        recallResponse.json<StationSnapshotResponse>().active_mining_operations[0]
          .return_origin_progress,
      ).toBeGreaterThan(0)
      expect(
        recallResponse.json<StationSnapshotResponse>().active_mining_operations[0]
          .return_origin_progress,
      ).toBeLessThan(1)

      const [operationAfterRecall] = await db
        .select({
          status: miningOperations.status,
          phaseStartedAt: miningOperations.phaseStartedAt,
          phaseFinishAt: miningOperations.phaseFinishAt,
          completedAt: miningOperations.completedAt,
        })
        .from(miningOperations)
        .where(eq(miningOperations.id, operationId))
        .limit(1)

      expect(operationAfterRecall?.status).toBe('returning')
      expect(operationAfterRecall?.completedAt).toBeNull()
      expect(operationAfterRecall?.phaseFinishAt).not.toBeNull()

      const scheduledReturnDurationMs =
        (operationAfterRecall?.phaseFinishAt?.getTime() ?? 0) -
        (operationAfterRecall?.phaseStartedAt?.getTime() ?? 0)
      expect(scheduledReturnDurationMs).toBe(expectedElapsedMsBeforeRecall)

      // The station wakes when the rig is home.
      expect(await selectWakeDueTimes()).toEqual([operationAfterRecall?.phaseFinishAt?.getTime()])
    },
  )

  it.runIf(process.env.RUN_DB_TESTS === '1')(
    'recall during mining gives the unmined units back to the asteroid and updates the scan',
    async () => {
      await clearTestDatabase()

      const clock = createTestClock()
      const { app, services } = buildTestServerWithServices({
        checkReadiness: async () => {},
        clock,
      })

      const startNowResponse = await app.inject({
        method: 'POST',
        url: '/v1/session/start-now',
      })
      const cookiePair = getSessionCookiePair(startNowResponse.headers['set-cookie'])
      const bootstrapResponse = await app.inject({
        method: 'GET',
        url: '/v1/session/bootstrap',
        headers: { cookie: cookiePair },
      })
      const playerId = bootstrapResponse.json<AuthenticatedSessionResponse>().profile.id

      const stationResponse = await app.inject({
        method: 'GET',
        url: '/v1/station',
        headers: { cookie: cookiePair },
      })
      const stationX = stationResponse.json<StationSnapshotResponse>().x
      const stationY = stationResponse.json<StationSnapshotResponse>().y

      const buildResponse = await app.inject({
        method: 'POST',
        url: '/v1/station/buildings',
        headers: { cookie: cookiePair },
        payload: {
          building_type: 'mining_docks',
          slot_index: 1,
        },
      })
      await buildLaunchSupport(app, cookiePair)
      expect(buildResponse.statusCode).toBe(200)

      const [targetAsteroid] = await db
        .insert(asteroid)
        .values({
          templateId: 'common_chondrite',
          x: stationX,
          y: stationY,
          remainingUnits: 700,
          seed: 'mining-seed-4',
          isDepleted: false,
        })
        .returning({ id: asteroid.id })

      const startOperationResponse = await app.inject({
        method: 'POST',
        url: '/v1/mining/operations',
        headers: { cookie: cookiePair },
        payload: {
          asteroid_id: targetAsteroid.id,
        },
      })
      expect(startOperationResponse.statusCode).toBe(200)
      const operationId =
        startOperationResponse.json<StationSnapshotResponse>().active_mining_operations[0].id

      // The asteroid lies on the station, so the rig arrives at once and mines from the launch.
      const rigConfig = testGameConfig.miningDockRig
      const minedBeforeRecall = 5
      clock.advance((minedBeforeRecall * 60_000) / rigConfig.miningSpeedUnitsPerMin)
      await processDueDomainEventsOnce(services)

      const [miningOperationRow] = await db
        .select({
          status: miningOperations.status,
          quantityTarget: miningOperations.quantityTarget,
        })
        .from(miningOperations)
        .where(eq(miningOperations.id, operationId))
        .limit(1)

      expect(miningOperationRow?.status).toBe('mining')

      const recallResponse = await app.inject({
        method: 'PATCH',
        url: `/v1/mining/operations/${operationId}`,
        headers: { cookie: cookiePair },
        payload: {
          action: 'recall',
        },
      })
      expect(recallResponse.statusCode).toBe(200)
      expect(
        recallResponse.json<StationSnapshotResponse>().active_mining_operations[0]
          ?.return_origin_progress,
      ).toBe(1)

      const [operationAfterRecall] = await db
        .select({
          status: miningOperations.status,
          quantity: miningOperations.quantity,
          quantityTarget: miningOperations.quantityTarget,
        })
        .from(miningOperations)
        .where(eq(miningOperations.id, operationId))
        .limit(1)
      expect(operationAfterRecall?.status).toBe('returning')
      expect(operationAfterRecall?.quantity).toBe(minedBeforeRecall)
      expect(operationAfterRecall?.quantityTarget).toBe(minedBeforeRecall)

      const [asteroidAfterRecall] = await db
        .select({
          remainingUnits: asteroid.remainingUnits,
        })
        .from(asteroid)
        .where(eq(asteroid.id, targetAsteroid.id))
        .limit(1)
      const [scanAfterRecall] = await db
        .select({
          remainingUnits: scannedAsteroids.remainingUnits,
        })
        .from(scannedAsteroids)
        .where(
          and(
            eq(scannedAsteroids.playerId, playerId),
            eq(scannedAsteroids.asteroidId, targetAsteroid.id),
          ),
        )
        .limit(1)

      expect(asteroidAfterRecall?.remainingUnits).toBe(700 - (operationAfterRecall?.quantity ?? 0))
      expect(scanAfterRecall?.remainingUnits).toBe(asteroidAfterRecall?.remainingUnits)
    },
  )

  it.runIf(process.env.RUN_DB_TESTS === '1')(
    'reserves min(cargo, remaining) at launch, brings it home and leaves the asteroid depleted',
    async () => {
      await clearTestDatabase()

      const clock = createTestClock()
      const { app, services } = buildTestServerWithServices({
        checkReadiness: async () => {},
        clock,
      })

      const startNowResponse = await app.inject({
        method: 'POST',
        url: '/v1/session/start-now',
      })
      const cookiePair = getSessionCookiePair(startNowResponse.headers['set-cookie'])
      const bootstrapResponse = await app.inject({
        method: 'GET',
        url: '/v1/session/bootstrap',
        headers: { cookie: cookiePair },
      })
      const playerId = bootstrapResponse.json<AuthenticatedSessionResponse>().profile.id

      const stationResponse = await app.inject({
        method: 'GET',
        url: '/v1/station',
        headers: { cookie: cookiePair },
      })
      const stationId = stationResponse.json<StationSnapshotResponse>().id
      const stationX = stationResponse.json<StationSnapshotResponse>().x
      const stationY = stationResponse.json<StationSnapshotResponse>().y

      const buildResponse = await app.inject({
        method: 'POST',
        url: '/v1/station/buildings',
        headers: { cookie: cookiePair },
        payload: {
          building_type: 'mining_docks',
          slot_index: 1,
        },
      })
      await buildLaunchSupport(app, cookiePair)
      expect(buildResponse.statusCode).toBe(200)

      const [targetAsteroid] = await db
        .insert(asteroid)
        .values({
          templateId: 'common_chondrite',
          x: stationX,
          y: stationY,
          remainingUnits: 300,
          seed: 'mining-seed-3',
          isDepleted: false,
        })
        .returning({ id: asteroid.id })

      const startOperationResponse = await app.inject({
        method: 'POST',
        url: '/v1/mining/operations',
        headers: { cookie: cookiePair },
        payload: {
          asteroid_id: targetAsteroid.id,
        },
      })
      expect(startOperationResponse.statusCode).toBe(200)
      const operationId =
        startOperationResponse.json<StationSnapshotResponse>().active_mining_operations[0].id

      clock.advance(600_000)
      await processDueDomainEventsOnce(services)
      let journalEntries = await selectJournalEntries()
      expect(journalEntries).toHaveLength(1)
      expect(journalEntries[0]).toMatchObject({
        importance: 'info',
        event_type: 'station.mining.rig.arrived.v1',
        description: 'Mining rig arrived at destination',
      })

      // The wake settled the station at its due time, the arrival, and moved to the next phase end,
      // the return 300 seconds later (the asteroid lies on the station), which is due too.
      expect(await selectWakeDueTimes()).toHaveLength(1)
      await processDueDomainEventsOnce(services)

      const [operationRow] = await db
        .select({
          quantity: miningOperations.quantity,
          quantityTarget: miningOperations.quantityTarget,
          completedAt: miningOperations.completedAt,
        })
        .from(miningOperations)
        .where(and(eq(miningOperations.id, operationId), eq(miningOperations.stationId, stationId)))
        .limit(1)

      expect(operationRow?.quantity).toBe(300)
      expect(operationRow?.quantityTarget).toBe(300)
      expect(operationRow?.completedAt).not.toBeNull()

      const [asteroidAfterMining] = await db
        .select({
          remainingUnits: asteroid.remainingUnits,
        })
        .from(asteroid)
        .where(eq(asteroid.id, targetAsteroid.id))
        .limit(1)
      expect(asteroidAfterMining?.remainingUnits).toBe(0)

      const [scanAfterMining] = await db
        .select({
          remainingUnits: scannedAsteroids.remainingUnits,
        })
        .from(scannedAsteroids)
        .where(
          and(
            eq(scannedAsteroids.playerId, playerId),
            eq(scannedAsteroids.asteroidId, targetAsteroid.id),
          ),
        )
        .limit(1)
      expect(scanAfterMining?.remainingUnits).toBe(0)

      // Only the wake of the station is left: its reactor runs dry of water later.
      const eventsResult = await pool.query<{ event_type: string }>(
        'select event_type from domain_events',
      )
      expect(eventsResult.rows.map((row) => row.event_type)).toEqual([STATION_WAKE_EVENT_TYPE])

      const composition = asteroidCompositionForTemplate(testGameCatalog, 'common_chondrite')
      if (!composition) {
        throw new Error('missing_common_chondrite_composition')
      }

      const expectedResourceList = formatJournalResourceList(
        testGameCatalog,
        allocateResourceBreakdown(operationRow?.quantity ?? 0, composition).entries(),
      )
      journalEntries = await selectJournalEntries()
      expect(journalEntries).toHaveLength(2)
      expect(journalEntries[0]).toMatchObject({
        importance: 'important',
        event_type: 'station.mining.rig.returned.v1',
        description: `Mining rig returned after depleting the asteroid with ${expectedResourceList}!`,
      })
      expect(journalEntries[0]?.metadata_json).toMatchObject({
        return_reason: 'asteroid_depleted',
      })
      expect(journalEntries[1]).toMatchObject({
        importance: 'info',
        event_type: 'station.mining.rig.arrived.v1',
      })
    },
  )

  it.runIf(process.env.RUN_DB_TESTS === '1')(
    'writes a distinct journal entry when the rig returns with full cargo before the asteroid is depleted',
    async () => {
      await clearTestDatabase()

      const clock = createTestClock()
      const { app, services } = buildTestServerWithServices({
        checkReadiness: async () => {},
        clock,
      })

      const startNowResponse = await app.inject({
        method: 'POST',
        url: '/v1/session/start-now',
      })
      const cookiePair = getSessionCookiePair(startNowResponse.headers['set-cookie'])

      const stationResponse = await app.inject({
        method: 'GET',
        url: '/v1/station',
        headers: { cookie: cookiePair },
      })
      const stationId = stationResponse.json<StationSnapshotResponse>().id
      const stationX = stationResponse.json<StationSnapshotResponse>().x
      const stationY = stationResponse.json<StationSnapshotResponse>().y

      const buildResponse = await app.inject({
        method: 'POST',
        url: '/v1/station/buildings',
        headers: { cookie: cookiePair },
        payload: {
          building_type: 'mining_docks',
          slot_index: 1,
        },
      })
      await buildLaunchSupport(app, cookiePair)
      expect(buildResponse.statusCode).toBe(200)

      const [targetAsteroid] = await db
        .insert(asteroid)
        .values({
          templateId: 'common_chondrite',
          x: stationX,
          y: stationY,
          remainingUnits: 900,
          seed: 'mining-full-cargo-seed',
          isDepleted: false,
        })
        .returning({ id: asteroid.id })

      const startOperationResponse = await app.inject({
        method: 'POST',
        url: '/v1/mining/operations',
        headers: { cookie: cookiePair },
        payload: {
          asteroid_id: targetAsteroid.id,
        },
      })
      expect(startOperationResponse.statusCode).toBe(200)
      const operationId =
        startOperationResponse.json<StationSnapshotResponse>().active_mining_operations[0].id

      clock.advance(600_000)
      await processDueDomainEventsOnce(services)
      clock.advance(600_000)
      await processDueDomainEventsOnce(services)
      clock.advance(60_000)
      await processDueDomainEventsOnce(services)

      const [operationRow] = await db
        .select({
          quantity: miningOperations.quantity,
        })
        .from(miningOperations)
        .where(and(eq(miningOperations.id, operationId), eq(miningOperations.stationId, stationId)))
        .limit(1)
      expect(operationRow?.quantity).toBe(600)

      const [asteroidAfterMining] = await db
        .select({
          remainingUnits: asteroid.remainingUnits,
        })
        .from(asteroid)
        .where(eq(asteroid.id, targetAsteroid.id))
        .limit(1)
      expect(asteroidAfterMining?.remainingUnits).toBe(300)

      const composition = asteroidCompositionForTemplate(testGameCatalog, 'common_chondrite')
      if (!composition) {
        throw new Error('missing_common_chondrite_composition')
      }

      const expectedResourceList = formatJournalResourceList(
        testGameCatalog,
        allocateResourceBreakdown(operationRow?.quantity ?? 0, composition).entries(),
      )

      const journalEntries = await selectJournalEntries()
      expect(journalEntries).toHaveLength(2)
      expect(journalEntries[0]).toMatchObject({
        importance: 'important',
        event_type: 'station.mining.rig.returned.v1',
        description: `Mining rig returned with full cargo: ${expectedResourceList}!`,
      })
      expect(journalEntries[0]?.metadata_json).toMatchObject({
        return_reason: 'cargo_full',
      })
    },
  )

  it.runIf(process.env.RUN_DB_TESTS === '1')(
    'does not write a returned journal entry when the rig comes back empty-handed',
    async () => {
      await clearTestDatabase()

      const clock = createTestClock()
      const { app, services } = buildTestServerWithServices({
        checkReadiness: async () => {},
        clock,
      })

      const startNowResponse = await app.inject({
        method: 'POST',
        url: '/v1/session/start-now',
      })
      const cookiePair = getSessionCookiePair(startNowResponse.headers['set-cookie'])

      await app.inject({
        method: 'POST',
        url: '/v1/station/buildings',
        headers: { cookie: cookiePair },
        payload: {
          building_type: 'mining_docks',
          slot_index: 1,
        },
      })
      await buildLaunchSupport(app, cookiePair)

      const stationResponse = await app.inject({
        method: 'GET',
        url: '/v1/station',
        headers: { cookie: cookiePair },
      })
      const stationX = stationResponse.json<StationSnapshotResponse>().x
      const stationY = stationResponse.json<StationSnapshotResponse>().y

      // Far enough that the rig is still flying out once the immediate-recall window is over.
      const [targetAsteroid] = await db
        .insert(asteroid)
        .values({
          templateId: 'common_chondrite',
          x: stationX + 300,
          y: stationY + 400,
          remainingUnits: 25,
          seed: 'journal-empty-return-seed',
          isDepleted: false,
        })
        .returning({ id: asteroid.id })

      const startOperationResponse = await app.inject({
        method: 'POST',
        url: '/v1/mining/operations',
        headers: { cookie: cookiePair },
        payload: {
          asteroid_id: targetAsteroid.id,
        },
      })
      expect(startOperationResponse.statusCode).toBe(200)
      const operationId =
        startOperationResponse.json<StationSnapshotResponse>().active_mining_operations[0].id

      clock.advance(IMMEDIATE_OUTBOUND_RECALL_WINDOW_MS + 5_000)
      const recallResponse = await app.inject({
        method: 'PATCH',
        url: `/v1/mining/operations/${operationId}`,
        headers: { cookie: cookiePair },
        payload: { action: 'recall' },
      })
      expect(recallResponse.statusCode).toBe(200)

      clock.advance(600_000)
      await processDueDomainEventsOnce(services)

      const [operationRow] = await db
        .select({ quantity: miningOperations.quantity, completedAt: miningOperations.completedAt })
        .from(miningOperations)
        .where(eq(miningOperations.id, operationId))
      expect(operationRow?.quantity).toBe(0)
      expect(operationRow?.completedAt).not.toBeNull()
      expect(await selectJournalEntries()).toEqual([])
    },
  )
})
