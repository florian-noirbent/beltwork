import { describe, expect, it } from 'vitest'
import { pool } from '../db/client.js'
import { processDueDomainEventsOnce } from '../services/domain-events.service.js'
import { BUILDING_UPGRADE_DURATION_MS } from '../services/station.service.js'
import { createTestClock, TEST_CLOCK_START } from '../test/testClock.js'
import { buildTestServer, buildTestServerWithServices } from '../test/testServer.js'
import type { ApiErrorResponse, StationSnapshotResponse } from '@beltwork/contracts'
import { clearTestDatabase } from '../test/testDatabase.js'
import { getSessionCookiePair } from '../test/sessionCookie.js'
import { placeBuilding } from '../test/stationFixtures.js'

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
      // Every enabled building of the catalog, in config order (station-build.routes.test.ts
      // checks the cost, duration and prerequisites of each entry).
      expect(
        stationResponse
          .json<StationSnapshotResponse>()
          .buildable_buildings.map((building) => building.id),
      ).toEqual([
        'fusion_reactor',
        'storage',
        'life_support',
        'scanner_survey',
        'refinery',
        'assembler',
        'mining_docks',
        'radiators',
      ])
    },
  )

  it.runIf(process.env.RUN_DB_TESTS === '1')(
    'starts a timed upgrade, schedules the wake row at its finish and returns the finish time',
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

      const buildingId = await placeBuilding(app, cookiePair, 'storage', 2)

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
          upgrade_started_at: TEST_CLOCK_START.toISOString(),
          upgrade_finish_at: anyString,
          slot_index: 2,
          factory_job: null,
          next_level: expect.objectContaining({ level: 2 }) as unknown,
        },
      ])

      const eventsResult = await pool.query<{
        event_type: string
        payload_json: unknown
        due_at: Date
      }>('select event_type, payload_json, due_at from domain_events where station_id = $1', [
        payload.id,
      ])
      // The station's one wake row, due when the upgrade finishes.
      expect(eventsResult.rows).toEqual([
        {
          event_type: 'station.wake.v1',
          payload_json: {},
          due_at: new Date(TEST_CLOCK_START.getTime() + BUILDING_UPGRADE_DURATION_MS),
        },
      ])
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

      const buildingId = await placeBuilding(app, cookiePair, 'storage', 2)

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

      const buildingId = await placeBuilding(app, cookiePair, 'storage', 2)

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
          upgrade_started_at: null,
          upgrade_finish_at: null,
          slot_index: 2,
          factory_job: null,
          next_level: expect.objectContaining({ level: 3 }) as unknown,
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

      const playerOneBuildingId = await placeBuilding(app, playerOneCookie, 'storage', 3)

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
