import { describe, expect, it } from 'vitest'
import { buildTestServer } from '../test/testServer.js'
import type { StationSnapshotResponse } from '@beltwork/contracts'
import { clearTestDatabase } from '../test/testDatabase.js'
import { getSessionCookiePair } from '../test/sessionCookie.js'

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
        { resource_key: 'conductors', amount: 45 },
        { resource_key: 'metals', amount: 50 },
        { resource_key: 'water', amount: 200 },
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
        'trade_dock',
        'station_thrusters',
      ])
    },
  )
})
