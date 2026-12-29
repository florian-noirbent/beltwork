import type { StationSnapshotResponse } from '@beltwork/contracts'
import type { FastifyInstance, LightMyRequestResponse } from 'fastify'
import { describe, expect, it } from 'vitest'
import { getSessionCookiePair } from '../test/sessionCookie.js'
import { placeBuilding, setStationInventory } from '../test/stationFixtures.js'
import { createTestClock } from '../test/testClock.js'
import { clearTestDatabase } from '../test/testDatabase.js'
import { buildTestServer } from '../test/testServer.js'

const runDbTests = process.env.RUN_DB_TESTS === '1'

type Pilot = { app: FastifyInstance; cookie: string; stationId: string }

async function startPilot(existing?: FastifyInstance): Promise<Pilot> {
  const app =
    existing ?? buildTestServer({ checkReadiness: async () => {}, clock: createTestClock() })
  const started = await app.inject({ method: 'POST', url: '/v1/session/start-now' })
  const cookie = getSessionCookiePair(started.headers['set-cookie'])
  const station = await app.inject({ method: 'GET', url: '/v1/station', headers: { cookie } })
  return { app, cookie, stationId: station.json<StationSnapshotResponse>().id }
}

function move(
  pilot: Pilot,
  buildingId: string,
  slotIndex: number,
): Promise<LightMyRequestResponse> {
  return pilot.app.inject({
    method: 'PATCH',
    url: `/v1/station/buildings/${buildingId}`,
    headers: { cookie: pilot.cookie },
    payload: { action: 'move', slot_index: slotIndex },
  })
}

async function snapshot(pilot: Pilot): Promise<StationSnapshotResponse> {
  const response = await pilot.app.inject({
    method: 'GET',
    url: '/v1/station',
    headers: { cookie: pilot.cookie },
  })
  return response.json<StationSnapshotResponse>()
}

function buildingOf(station: StationSnapshotResponse, buildingType: string) {
  const building = station.buildings.find((existing) => existing.building_type === buildingType)
  if (!building) {
    throw new Error(`the station has no ${buildingType}`)
  }
  return building
}

describe.runIf(runDbTests)(
  'PATCH /v1/station/buildings/:buildingId with { "action": "move" }',
  () => {
    it('swaps a building with one under construction, whose timer goes on, and stores it', async () => {
      await clearTestDatabase()
      const pilot = await startPilot()
      await setStationInventory(pilot.stationId, { metals: 200, conductors: 100, water: 200 })
      await placeBuilding(pilot.app, pilot.cookie, 'storage', 1)
      const built = await pilot.app.inject({
        method: 'POST',
        url: '/v1/station/buildings',
        headers: { cookie: pilot.cookie },
        payload: { building_type: 'life_support', slot_index: 4 },
      })
      expect(built.statusCode).toBe(200)
      const before = built.json<StationSnapshotResponse>()
      const storage = buildingOf(before, 'storage')
      const lifeSupport = buildingOf(before, 'life_support')

      const response = await move(pilot, storage.id, lifeSupport.slot_index)

      expect(response.statusCode).toBe(200)
      const after = response.json<StationSnapshotResponse>()
      expect(after).toEqual({
        ...before,
        buildings: [
          { ...lifeSupport, slot_index: storage.slot_index },
          { ...storage, slot_index: lifeSupport.slot_index },
        ],
      })
      expect(await snapshot(pilot)).toEqual(after)
    })

    it('moves a building to an empty slot', async () => {
      await clearTestDatabase()
      const pilot = await startPilot()
      await placeBuilding(pilot.app, pilot.cookie, 'storage', 1)
      const { id } = buildingOf(await snapshot(pilot), 'storage')

      const response = await move(pilot, id, 10)

      expect(response.statusCode).toBe(200)
      expect(buildingOf(await snapshot(pilot), 'storage').slot_index).toBe(10)
    })

    it('refuses a slot that the station does not have, and an unknown or foreign building', async () => {
      await clearTestDatabase()
      const pilot = await startPilot()
      await placeBuilding(pilot.app, pilot.cookie, 'storage', 1)
      const { id } = buildingOf(await snapshot(pilot), 'storage')
      const other = await startPilot(pilot.app)

      for (const slotIndex of [0, 11, 1.5]) {
        const response = await move(pilot, id, slotIndex)
        expect(response.statusCode).toBe(400)
        expect(response.json()).toMatchObject({ error: 'invalid_payload' })
      }
      for (const response of [await move(pilot, 'not-a-uuid', 2), await move(other, id, 2)]) {
        expect(response.statusCode).toBe(404)
        expect(response.json()).toEqual({ error: 'building_not_found' })
      }
    })
  },
)
