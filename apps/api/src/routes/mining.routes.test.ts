import { allocateResourceBreakdown } from '@beltwork/domain'
import { and, eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { db, pool } from '../db/client.js'
import { asteroid, miningOperations, scannedAsteroids } from '../db/schema.js'
import { formatJournalResourceList } from '../services/journal.service.js'
import { asteroidCompositionForTemplate } from '../services/mining-config.service.js'
import { testGameCatalog, testGameConfig } from '../test/testGameConfig.js'
import { processDueDomainEventsOnce } from '../services/domain-events.service.js'
import { IMMEDIATE_OUTBOUND_RECALL_WINDOW_MS } from '../services/mining.service.js'
import { createTestClock } from '../test/testClock.js'
import { buildTestServer, buildTestServerWithServices } from '../test/testServer.js'
import type { AuthenticatedSessionResponse, StationSnapshotResponse } from '@beltwork/contracts'
import { clearTestDatabase } from '../test/testDatabase.js'
import { getSessionCookiePair } from '../test/sessionCookie.js'
import { buildStorage } from '../test/stationFixtures.js'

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
    'starts mining operation and enqueues arrival event',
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
      await buildStorage(app, cookiePair)
      expect(buildResponse.statusCode).toBe(200)

      const [targetAsteroid] = await db
        .insert(asteroid)
        .values({
          templateId: 'common_chondrite',
          x: 50,
          y: 80,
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

      const eventsResult = await pool.query(
        'select event_type from domain_events where station_id = $1 and event_type = $2',
        [stationId, 'station.mining.rig.arrived.v1'],
      )
      expect(eventsResult.rows).toHaveLength(1)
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
      await buildStorage(app, cookiePair)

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
    'writes a warning journal entry when the rig arrives on an occupied destination',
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

      const bootstrapResponse = await app.inject({
        method: 'GET',
        url: '/v1/session/bootstrap',
        headers: { cookie: cookiePair },
      })
      const currentPlayerId = bootstrapResponse.json<AuthenticatedSessionResponse>().profile.id
      const currentStationId = stationResponse.json<StationSnapshotResponse>().id

      await app.inject({
        method: 'POST',
        url: '/v1/station/buildings',
        headers: { cookie: cookiePair },
        payload: {
          building_type: 'mining_docks',
          slot_index: 1,
        },
      })
      await buildStorage(app, cookiePair)

      const [targetAsteroid] = await db
        .insert(asteroid)
        .values({
          templateId: 'common_chondrite',
          x: stationX + 50,
          y: stationY + 50,
          remainingUnits: 400,
          seed: 'journal-occupied-seed',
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

      await pool.query(
        `insert into players (id, display_name, auth_type) values ($1, $2, 'guest')`,
        ['00000000-0000-0000-0000-000000009001', 'Occupying Player'],
      )
      await pool.query(`insert into stations (id, player_id, x, y) values ($1, $2, $3, $4)`, [
        '00000000-0000-0000-0000-000000009101',
        '00000000-0000-0000-0000-000000009001',
        stationX + 10,
        stationY + 10,
      ])
      await pool.query(
        `insert into mining_operations (
           id, station_id, asteroid_id, status, started_at, phase_started_at, cargo_capacity,
           quantity, quantity_target, created_at, updated_at
         ) values ($1, $2, $3, 'mining', now(), now(), 50, 0, 50, now(), now())`,
        [
          '00000000-0000-0000-0000-000000009201',
          '00000000-0000-0000-0000-000000009101',
          targetAsteroid.id,
        ],
      )

      clock.advance(600_000)
      await processDueDomainEventsOnce(services)

      const journalEntries = await selectJournalEntries()
      expect(journalEntries[0]).toMatchObject({
        importance: 'warning',
        event_type: 'station.mining.rig.arrived.v1',
        description: 'Mining rig arrived on an occupied destination!',
      })
      expect(journalEntries[0]?.metadata_json).toMatchObject({
        outcome: 'occupied_destination',
      })

      const playerEntries = await pool.query<{ count: number }>(
        `select count(*)::integer as count
         from player_journal_entries
         where player_id = $1 and station_id = $2`,
        [currentPlayerId, currentStationId],
      )
      expect(playerEntries.rows[0]?.count).toBe(1)
    },
  )

  it.runIf(process.env.RUN_DB_TESTS === '1')(
    'writes a warning journal entry when the rig arrives at a depleted destination',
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
      await buildStorage(app, cookiePair)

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
          remainingUnits: 50,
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

      await db
        .update(asteroid)
        .set({
          remainingUnits: 0,
          isDepleted: true,
        })
        .where(eq(asteroid.id, targetAsteroid.id))

      clock.advance(600_000)
      await processDueDomainEventsOnce(services)

      const journalEntries = await selectJournalEntries()
      expect(journalEntries[0]).toMatchObject({
        importance: 'warning',
        event_type: 'station.mining.rig.arrived.v1',
        description: 'Mining rig arrived at a depleted destination!',
      })
    },
  )

  it.runIf(process.env.RUN_DB_TESTS === '1')(
    'recalls outbound operation within 10s and completes immediately with no queued return event',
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
      await buildStorage(app, cookiePair)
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
      expect(scanAfterRecall?.remainingUnits).toBe(555)

      const returnEvents = await pool.query<{ count: number }>(
        `select count(*)::integer as count
         from domain_events
         where event_type = 'station.mining.rig.returned.v1'
           and payload_json->>'operation_id' = $1`,
        [operationId],
      )
      expect(returnEvents.rows[0]?.count).toBe(0)

      const arrivalEvents = await pool.query<{ count: number }>(
        `select count(*)::integer as count
         from domain_events
         where event_type = 'station.mining.rig.arrived.v1'
           and payload_json->>'operation_id' = $1`,
        [operationId],
      )
      expect(arrivalEvents.rows[0]?.count).toBe(0)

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
      await buildStorage(app, cookiePair)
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

      const returnEvents = await pool.query<{ count: number }>(
        `select count(*)::integer as count
         from domain_events
         where event_type = 'station.mining.rig.returned.v1'
           and payload_json->>'operation_id' = $1`,
        [operationId],
      )
      expect(returnEvents.rows[0]?.count).toBe(1)
    },
  )

  it.runIf(process.env.RUN_DB_TESTS === '1')(
    'recall during mining decrements asteroid and updates scanned snapshot',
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
      await buildStorage(app, cookiePair)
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

      clock.advance(600_000)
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

      const rigConfig = testGameConfig.miningDockRig
      const oneUnitElapsedMs = Math.max(1, Math.ceil(60_000 / rigConfig.miningSpeedUnitsPerMin) + 5)
      const forcedPhaseStartedAt = new Date(clock.now().getTime() - oneUnitElapsedMs)
      await db
        .update(miningOperations)
        .set({
          phaseStartedAt: forcedPhaseStartedAt,
        })
        .where(eq(miningOperations.id, operationId))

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
      expect(operationAfterRecall?.quantity).toBeGreaterThan(0)
      expect(operationAfterRecall?.quantity).toBeLessThanOrEqual(
        operationAfterRecall?.quantityTarget ?? 0,
      )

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
    'finalizes mining operation quantity using min(cargo, remaining) and decrements asteroid units',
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
      await buildStorage(app, cookiePair)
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

      clock.advance(600_000)
      await processDueDomainEventsOnce(services)
      journalEntries = await selectJournalEntries()
      expect(journalEntries).toHaveLength(1)

      clock.advance(60_000)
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

      const eventsResult = await pool.query<{ count: number }>(
        'select count(*)::integer as count from domain_events',
      )
      expect(eventsResult.rows[0]?.count).toBe(0)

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
      await buildStorage(app, cookiePair)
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
      await buildStorage(app, cookiePair)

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
          x: stationX + 120,
          y: stationY + 40,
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

      await db
        .update(asteroid)
        .set({
          remainingUnits: 0,
          isDepleted: true,
        })
        .where(eq(asteroid.id, targetAsteroid.id))

      clock.advance(600_000)
      await processDueDomainEventsOnce(services)
      clock.advance(600_000)
      await processDueDomainEventsOnce(services)

      const journalEntries = await selectJournalEntries()
      expect(journalEntries).toHaveLength(1)
      expect(journalEntries[0]).toMatchObject({
        importance: 'warning',
        event_type: 'station.mining.rig.arrived.v1',
        description: 'Mining rig arrived at a depleted destination!',
      })
    },
  )
})
