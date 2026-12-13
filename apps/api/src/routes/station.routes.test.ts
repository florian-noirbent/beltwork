import { describe, expect, it } from 'vitest'
import { pool } from '../db/client.js'
import { processDueDomainEventsOnce } from '../services/domain-events.service.js'
import { BUILDING_UPGRADE_DURATION_MS } from '../services/station.service.js'
import { createTestClock, TEST_CLOCK_START } from '../test/testClock.js'
import { buildTestServer, buildTestServerWithServices } from '../test/testServer.js'
import type { ApiErrorResponse, StationSnapshotResponse } from '@beltwork/contracts'
import { clearTestDatabase } from '../test/testDatabase.js'
import { getSessionCookiePair } from '../test/sessionCookie.js'

/**
 * `expect.any(String)` typed as `unknown`, so it can sit inside typed expected objects without
 * spreading `any` into them.
 */
const anyString: unknown = expect.any(String)

describe('station routes', () => {
  it('requires authentication for station snapshot', async () => {
    const app = buildTestServer({
      checkReadiness: async () => {},
    })

    const response = await app.inject({
      method: 'GET',
      url: '/v1/station',
    })

    expect(response.statusCode).toBe(401)
    expect(response.json()).toEqual({ error: 'unauthorized' })
  })

  it('requires authentication for station building creation', async () => {
    const app = buildTestServer({
      checkReadiness: async () => {},
    })

    const response = await app.inject({
      method: 'POST',
      url: '/v1/station/buildings',
      payload: {
        building_type: 'fusion_reactor',
        slot_index: 1,
      },
    })

    expect(response.statusCode).toBe(401)
    expect(response.json()).toEqual({ error: 'unauthorized' })
  })

  it('requires authentication for station building upgrade', async () => {
    const app = buildTestServer({
      checkReadiness: async () => {},
    })

    const response = await app.inject({
      method: 'PATCH',
      url: '/v1/station/buildings/00000000-0000-0000-0000-000000000001',
    })

    expect(response.statusCode).toBe(401)
    expect(response.json()).toEqual({ error: 'unauthorized' })
  })

  it.runIf(process.env.RUN_DB_TESTS === '1')(
    'returns seeded startup inventory for a new guest station',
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

      const stationResponse = await app.inject({
        method: 'GET',
        url: '/v1/station',
        headers: {
          cookie: cookiePair,
        },
      })

      expect(stationResponse.statusCode).toBe(200)
      expect(stationResponse.json<StationSnapshotResponse>().id).toEqual(expect.any(String))
      expect(stationResponse.json<StationSnapshotResponse>().x).toEqual(expect.any(Number))
      expect(stationResponse.json<StationSnapshotResponse>().y).toEqual(expect.any(Number))
      expect(stationResponse.json<StationSnapshotResponse>().inventory).toEqual([
        { resource_key: 'carbon_materials', amount: 15 },
        { resource_key: 'conductors', amount: 25 },
        { resource_key: 'metals', amount: 50 },
        { resource_key: 'water', amount: 100 },
      ])
      expect(stationResponse.json<StationSnapshotResponse>().buildings).toEqual([])
      expect(stationResponse.json<StationSnapshotResponse>().buildable_buildings).toEqual([
        { id: 'fusion_reactor', name: 'Fusion Reactor' },
        { id: 'life_support', name: 'Life Support' },
        { id: 'radiators', name: 'Radiators' },
        { id: 'mining_docks', name: 'Mining Docks' },
        { id: 'scanner_survey', name: 'Scanner and Survey' },
        { id: 'refinery', name: 'Refinery' },
        { id: 'assembler', name: 'Assembler' },
        { id: 'storage', name: 'Storage' },
      ])
    },
  )

  it.runIf(process.env.RUN_DB_TESTS === '1')(
    'dates a new building with the clock time',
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

      const builtAt = new Date(TEST_CLOCK_START.getTime() + 60_000)
      clock.set(builtAt)
      const buildResponse = await app.inject({
        method: 'POST',
        url: '/v1/station/buildings',
        headers: {
          cookie: cookiePair,
        },
        payload: {
          building_type: 'storage',
          slot_index: 1,
        },
      })
      expect(buildResponse.statusCode).toBe(200)

      const buildingResult = await pool.query<{ created_at: Date; updated_at: Date }>(
        'select created_at, updated_at from station_buildings',
      )
      expect(buildingResult.rows).toEqual([{ created_at: builtAt, updated_at: builtAt }])
    },
  )

  it.runIf(process.env.RUN_DB_TESTS === '1')(
    'returns 400 for out-of-range slot index payload',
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

      const buildResponse = await app.inject({
        method: 'POST',
        url: '/v1/station/buildings',
        headers: {
          cookie: cookiePair,
        },
        payload: {
          building_type: 'fusion_reactor',
          slot_index: 11,
        },
      })

      expect(buildResponse.statusCode).toBe(400)
      expect(buildResponse.json<ApiErrorResponse>().error).toBe('invalid_payload')
    },
  )

  it.runIf(process.env.RUN_DB_TESTS === '1')(
    'returns 400 for unsupported building type',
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

      const buildResponse = await app.inject({
        method: 'POST',
        url: '/v1/station/buildings',
        headers: {
          cookie: cookiePair,
        },
        payload: {
          building_type: 'unknown_building',
          slot_index: 1,
        },
      })

      expect(buildResponse.statusCode).toBe(400)
      expect(buildResponse.json()).toEqual({ error: 'unsupported_building_type' })
    },
  )

  it.runIf(process.env.RUN_DB_TESTS === '1')(
    'creates a temporary building and assigns it to selected slot',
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

      const buildResponse = await app.inject({
        method: 'POST',
        url: '/v1/station/buildings',
        headers: {
          cookie: cookiePair,
        },
        payload: {
          building_type: 'fusion_reactor',
          slot_index: 1,
        },
      })

      expect(buildResponse.statusCode).toBe(200)
      const payload = buildResponse.json<StationSnapshotResponse>()
      expect(payload.id).toEqual(expect.any(String))
      expect(payload.x).toEqual(expect.any(Number))
      expect(payload.y).toEqual(expect.any(Number))
      expect(payload.buildings).toEqual([
        {
          id: anyString,
          building_type: 'fusion_reactor',
          level: 1,
          status: 'idle',
          upgrade_finish_at: null,
          slot_index: 1,
        },
      ])
      expect(payload.buildable_buildings).toEqual([
        { id: 'life_support', name: 'Life Support' },
        { id: 'radiators', name: 'Radiators' },
        { id: 'mining_docks', name: 'Mining Docks' },
        { id: 'scanner_survey', name: 'Scanner and Survey' },
        { id: 'refinery', name: 'Refinery' },
        { id: 'assembler', name: 'Assembler' },
        { id: 'storage', name: 'Storage' },
      ])
    },
  )

  it.runIf(process.env.RUN_DB_TESTS === '1')(
    'returns 409 when placing a building into an occupied slot',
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

      const firstBuildResponse = await app.inject({
        method: 'POST',
        url: '/v1/station/buildings',
        headers: {
          cookie: cookiePair,
        },
        payload: {
          building_type: 'fusion_reactor',
          slot_index: 1,
        },
      })
      expect(firstBuildResponse.statusCode).toBe(200)

      const secondBuildResponse = await app.inject({
        method: 'POST',
        url: '/v1/station/buildings',
        headers: {
          cookie: cookiePair,
        },
        payload: {
          building_type: 'life_support',
          slot_index: 1,
        },
      })

      expect(secondBuildResponse.statusCode).toBe(409)
      expect(secondBuildResponse.json()).toEqual({ error: 'slot_occupied' })
    },
  )

  it.runIf(process.env.RUN_DB_TESTS === '1')(
    'returns 409 when building type already exists in station',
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

      const firstBuildResponse = await app.inject({
        method: 'POST',
        url: '/v1/station/buildings',
        headers: {
          cookie: cookiePair,
        },
        payload: {
          building_type: 'fusion_reactor',
          slot_index: 1,
        },
      })
      expect(firstBuildResponse.statusCode).toBe(200)

      const secondBuildResponse = await app.inject({
        method: 'POST',
        url: '/v1/station/buildings',
        headers: {
          cookie: cookiePair,
        },
        payload: {
          building_type: 'fusion_reactor',
          slot_index: 2,
        },
      })

      expect(secondBuildResponse.statusCode).toBe(409)
      expect(secondBuildResponse.json()).toEqual({ error: 'building_type_already_exists' })
    },
  )

  it.runIf(process.env.RUN_DB_TESTS === '1')(
    'keeps layout and building rows consistent under concurrent same-slot builds',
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

      const stationResponse = await app.inject({
        method: 'GET',
        url: '/v1/station',
        headers: {
          cookie: cookiePair,
        },
      })
      expect(stationResponse.statusCode).toBe(200)
      const stationId = stationResponse.json<StationSnapshotResponse>().id

      const lockClient = await pool.connect()
      try {
        await lockClient.query('begin')
        await lockClient.query('select id from stations where id = $1 for update', [stationId])

        const buildOnePromise = app.inject({
          method: 'POST',
          url: '/v1/station/buildings',
          headers: {
            cookie: cookiePair,
          },
          payload: {
            building_type: 'fusion_reactor',
            slot_index: 1,
          },
        })

        const buildTwoPromise = app.inject({
          method: 'POST',
          url: '/v1/station/buildings',
          headers: {
            cookie: cookiePair,
          },
          payload: {
            building_type: 'life_support',
            slot_index: 1,
          },
        })

        await new Promise<void>((resolve) => {
          setTimeout(resolve, 50)
        })
        await lockClient.query('commit')

        const [buildOneResponse, buildTwoResponse] = await Promise.all([
          buildOnePromise,
          buildTwoPromise,
        ])
        const responses = [buildOneResponse, buildTwoResponse]
        const successResponses = responses.filter((response) => response.statusCode === 200)
        const conflictResponses = responses.filter((response) => response.statusCode === 409)

        expect(successResponses).toHaveLength(1)
        expect(conflictResponses).toHaveLength(1)
        expect(conflictResponses[0]?.json()).toEqual({ error: 'slot_occupied' })

        const finalSnapshotResponse = await app.inject({
          method: 'GET',
          url: '/v1/station',
          headers: {
            cookie: cookiePair,
          },
        })

        expect(finalSnapshotResponse.statusCode).toBe(200)
        const finalSnapshot = finalSnapshotResponse.json<StationSnapshotResponse>()
        expect(finalSnapshot.buildings).toHaveLength(1)
        expect(finalSnapshot.buildings[0]).toMatchObject({ slot_index: 1 })
      } finally {
        try {
          await lockClient.query('rollback')
        } catch {
          // The transaction may already be closed; releasing the client is enough.
        }
        lockClient.release()
      }
    },
  )

  it.runIf(process.env.RUN_DB_TESTS === '1')(
    'starts timed upgrade event and returns upgrading status with finish time',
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

      const buildResponse = await app.inject({
        method: 'POST',
        url: '/v1/station/buildings',
        headers: {
          cookie: cookiePair,
        },
        payload: {
          building_type: 'storage',
          slot_index: 2,
        },
      })

      expect(buildResponse.statusCode).toBe(200)
      const buildingId = buildResponse.json<StationSnapshotResponse>().buildings[0].id

      const upgradeResponse = await app.inject({
        method: 'PATCH',
        url: `/v1/station/buildings/${buildingId}`,
        headers: {
          cookie: cookiePair,
        },
        payload: {
          action: 'upgrade',
        },
      })

      expect(upgradeResponse.statusCode).toBe(200)
      const payload = upgradeResponse.json<StationSnapshotResponse>()
      expect(payload.buildings).toEqual([
        {
          id: buildingId,
          building_type: 'storage',
          level: 1,
          status: 'upgrading',
          upgrade_finish_at: anyString,
          slot_index: 2,
        },
      ])

      const eventsResult = await pool.query<{
        event_type: string
        payload_json: unknown
        due_at: Date
      }>('select event_type, payload_json, due_at from domain_events where station_id = $1', [
        payload.id,
      ])
      expect(eventsResult.rows).toHaveLength(1)
      const eventRow = eventsResult.rows[0]
      expect(eventRow?.event_type).toBe('station.building.upgrade.finalize.v1')
      expect(eventRow?.payload_json).toMatchObject({
        building_id: buildingId,
        upgrade_started_at: anyString,
      })
      expect(eventRow?.due_at).toEqual(
        new Date(TEST_CLOCK_START.getTime() + BUILDING_UPGRADE_DURATION_MS),
      )
    },
  )

  it.runIf(process.env.RUN_DB_TESTS === '1')(
    'returns 409 when upgrading a building that is already upgrading',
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

      const buildResponse = await app.inject({
        method: 'POST',
        url: '/v1/station/buildings',
        headers: {
          cookie: cookiePair,
        },
        payload: {
          building_type: 'storage',
          slot_index: 2,
        },
      })

      expect(buildResponse.statusCode).toBe(200)
      const buildingId = buildResponse.json<StationSnapshotResponse>().buildings[0].id

      const firstUpgradeResponse = await app.inject({
        method: 'PATCH',
        url: `/v1/station/buildings/${buildingId}`,
        headers: {
          cookie: cookiePair,
        },
        payload: {
          action: 'upgrade',
        },
      })
      expect(firstUpgradeResponse.statusCode).toBe(200)

      const secondUpgradeResponse = await app.inject({
        method: 'PATCH',
        url: `/v1/station/buildings/${buildingId}`,
        headers: {
          cookie: cookiePair,
        },
        payload: {
          action: 'upgrade',
        },
      })

      expect(secondUpgradeResponse.statusCode).toBe(409)
      expect(secondUpgradeResponse.json()).toEqual({ error: 'building_already_upgrading' })

      const eventCountResult = await pool.query<{ count: number }>(
        'select count(*)::integer as count from domain_events',
      )
      expect(eventCountResult.rows[0]?.count).toBe(1)
    },
  )

  it.runIf(process.env.RUN_DB_TESTS === '1')(
    'finalizes due upgrade events, increments level, deletes the event row, and writes a journal entry',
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

      const buildResponse = await app.inject({
        method: 'POST',
        url: '/v1/station/buildings',
        headers: {
          cookie: cookiePair,
        },
        payload: {
          building_type: 'storage',
          slot_index: 2,
        },
      })

      expect(buildResponse.statusCode).toBe(200)
      const buildingId = buildResponse.json<StationSnapshotResponse>().buildings[0].id

      const upgradeResponse = await app.inject({
        method: 'PATCH',
        url: `/v1/station/buildings/${buildingId}`,
        headers: {
          cookie: cookiePair,
        },
        payload: {
          action: 'upgrade',
        },
      })
      expect(upgradeResponse.statusCode).toBe(200)

      clock.advance(BUILDING_UPGRADE_DURATION_MS)
      await processDueDomainEventsOnce(services)

      const stationAfterFinalizeResponse = await app.inject({
        method: 'GET',
        url: '/v1/station',
        headers: {
          cookie: cookiePair,
        },
      })
      expect(stationAfterFinalizeResponse.statusCode).toBe(200)
      expect(stationAfterFinalizeResponse.json<StationSnapshotResponse>().buildings).toEqual([
        {
          id: buildingId,
          building_type: 'storage',
          level: 2,
          status: 'idle',
          upgrade_finish_at: null,
          slot_index: 2,
        },
      ])

      const buildingStateResult = await pool.query<{
        level: number
        upgrade_started_at: Date | null
      }>('select level, upgrade_started_at from station_buildings where id = $1', [buildingId])
      expect(buildingStateResult.rows).toHaveLength(1)
      expect(buildingStateResult.rows[0]?.level).toBe(2)
      expect(buildingStateResult.rows[0]?.upgrade_started_at).toBeNull()

      const eventCountResult = await pool.query<{ count: number }>(
        'select count(*)::integer as count from domain_events',
      )
      expect(eventCountResult.rows[0]?.count).toBe(0)

      const journalEntriesResult = await pool.query(
        `select importance, description, event_type
         from player_journal_entries
         order by occurred_at desc
         limit 1`,
      )
      expect(journalEntriesResult.rows).toHaveLength(1)
      expect(journalEntriesResult.rows[0]).toMatchObject({
        importance: 'important',
        event_type: 'station.building.upgrade.finalize.v1',
        description: 'Storage upgraded to level 2!',
      })
    },
  )

  it.runIf(process.env.RUN_DB_TESTS === '1')(
    'returns 404 for malformed building id on upgrade',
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

      const upgradeResponse = await app.inject({
        method: 'PATCH',
        url: '/v1/station/buildings/not-a-uuid',
        headers: {
          cookie: cookiePair,
        },
        payload: {
          action: 'upgrade',
        },
      })

      expect(upgradeResponse.statusCode).toBe(404)
      expect(upgradeResponse.json()).toEqual({ error: 'building_not_found' })
    },
  )

  it.runIf(process.env.RUN_DB_TESTS === '1')(
    'returns 400 for invalid upgrade action payload',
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

      const upgradeResponse = await app.inject({
        method: 'PATCH',
        url: '/v1/station/buildings/00000000-0000-0000-0000-000000000001',
        headers: {
          cookie: cookiePair,
        },
        payload: {
          action: 'not_upgrade',
        },
      })

      expect(upgradeResponse.statusCode).toBe(400)
      expect(upgradeResponse.json<ApiErrorResponse>().error).toBe('invalid_payload')
    },
  )

  it.runIf(process.env.RUN_DB_TESTS === '1')(
    'returns 404 when upgrading an unknown building id',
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

      const upgradeResponse = await app.inject({
        method: 'PATCH',
        url: '/v1/station/buildings/00000000-0000-0000-0000-000000000001',
        headers: {
          cookie: cookiePair,
        },
        payload: {
          action: 'upgrade',
        },
      })

      expect(upgradeResponse.statusCode).toBe(404)
      expect(upgradeResponse.json()).toEqual({ error: 'building_not_found' })
    },
  )

  it.runIf(process.env.RUN_DB_TESTS === '1')(
    'returns 404 when upgrading a building owned by another player',
    async () => {
      await clearTestDatabase()

      const app = buildTestServer({
        checkReadiness: async () => {},
      })

      const playerOneStart = await app.inject({
        method: 'POST',
        url: '/v1/session/start-now',
      })
      const playerOneCookie = getSessionCookiePair(playerOneStart.headers['set-cookie'])

      const buildResponse = await app.inject({
        method: 'POST',
        url: '/v1/station/buildings',
        headers: {
          cookie: playerOneCookie,
        },
        payload: {
          building_type: 'storage',
          slot_index: 3,
        },
      })

      expect(buildResponse.statusCode).toBe(200)
      const playerOneBuildingId = buildResponse.json<StationSnapshotResponse>().buildings[0].id

      const playerTwoStart = await app.inject({
        method: 'POST',
        url: '/v1/session/start-now',
      })
      const playerTwoCookie = getSessionCookiePair(playerTwoStart.headers['set-cookie'])

      const upgradeResponse = await app.inject({
        method: 'PATCH',
        url: `/v1/station/buildings/${playerOneBuildingId}`,
        headers: {
          cookie: playerTwoCookie,
        },
        payload: {
          action: 'upgrade',
        },
      })

      expect(upgradeResponse.statusCode).toBe(404)
      expect(upgradeResponse.json()).toEqual({ error: 'building_not_found' })
    },
  )
})
