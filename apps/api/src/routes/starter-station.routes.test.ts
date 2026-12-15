import type { StationSnapshotResponse } from '@beltwork/contracts'
import type { FastifyInstance } from 'fastify'
import { describe, expect, it } from 'vitest'
import { db } from '../db/client.js'
import { asteroid } from '../db/schema.js'
import { getSessionCookiePair } from '../test/sessionCookie.js'
import { clearTestDatabase } from '../test/testDatabase.js'
import { repositoryGameConfig } from '../test/testGameConfig.js'
import { buildTestServer } from '../test/testServer.js'

/**
 * The starter station of roadmap item `P2-07` (decision D14): a new station gets the startup
 * buildings of `gameconfig/new-station.json`, built and idle, beside its starting kit, so a new
 * player can launch a rig at once and pay for the next building. The other route tests use a
 * station that starts bare (`test/testGameConfig.ts`); these use the repository's config as it is.
 */

const runDbTests = process.env.RUN_DB_TESTS === '1'
const newStation = repositoryGameConfig.catalog.config.newStation

type Pilot = { app: FastifyInstance; cookie: string; station: StationSnapshotResponse }

async function startPilot(): Promise<Pilot> {
  await clearTestDatabase()
  const app = buildTestServer({ ...repositoryGameConfig, checkReadiness: async () => {} })
  const started = await app.inject({ method: 'POST', url: '/v1/session/start-now' })
  const cookie = getSessionCookiePair(started.headers['set-cookie'])
  const response = await app.inject({ method: 'GET', url: '/v1/station', headers: { cookie } })
  expect(response.statusCode).toBe(200)
  return { app, cookie, station: response.json<StationSnapshotResponse>() }
}

/** A common asteroid of 600 units at the station's position. */
async function insertAsteroidAt(station: StationSnapshotResponse): Promise<string> {
  const [row] = await db
    .insert(asteroid)
    .values({
      templateId: 'common_chondrite',
      x: station.x,
      y: station.y,
      remainingUnits: 600,
      seed: 'starter-station',
      isDepleted: false,
    })
    .returning({ id: asteroid.id })
  if (!row) {
    throw new Error('no asteroid inserted')
  }
  return row.id
}

describe('starter station', () => {
  it('starts with at least one startup building in the repository config', () => {
    expect(newStation.startup_buildings.length).toBeGreaterThan(0)
  })

  it.runIf(runDbTests)(
    'gives a new station its startup buildings, built and idle, and its starting kit',
    async () => {
      const { station } = await startPilot()

      expect(station.buildings).toEqual(
        newStation.startup_buildings.map((startup) => ({
          id: expect.any(String) as unknown,
          building_type: startup.building_id,
          level: startup.level,
          status: 'idle',
          upgrade_finish_at: null,
          slot_index: startup.slot_index,
          factory_job: null,
        })),
      )
      // Read at the creation instant: nothing is burned yet.
      expect(
        Object.fromEntries(station.inventory.map((line) => [line.resource_key, line.amount])),
      ).toEqual(
        Object.fromEntries(
          newStation.startup_resources.map((line) => [line.resource_key, line.amount]),
        ),
      )
      expect(station.mining_rig_capacity).toBeGreaterThan(0)
    },
  )

  it.runIf(runDbTests)('lets a new station launch a rig at once', async () => {
    const pilot = await startPilot()
    const asteroidId = await insertAsteroidAt(pilot.station)

    const response = await pilot.app.inject({
      method: 'POST',
      url: '/v1/mining/operations',
      headers: { cookie: pilot.cookie },
      payload: { asteroid_id: asteroidId },
    })

    expect(response.statusCode).toBe(200)
    expect(response.json<StationSnapshotResponse>().active_mining_operations).toEqual([
      expect.objectContaining({ asteroid_id: asteroidId, status: 'flying_to_destination' }),
    ])
  })

  it.runIf(runDbTests)(
    'lets a new station pay for life support, the prerequisite of the refinery',
    async () => {
      const pilot = await startPilot()
      const freeSlot =
        Math.max(...newStation.startup_buildings.map((startup) => startup.slot_index)) + 1

      const response = await pilot.app.inject({
        method: 'POST',
        url: '/v1/station/buildings',
        headers: { cookie: pilot.cookie },
        payload: { building_type: 'life_support', slot_index: freeSlot },
      })

      expect(response.statusCode).toBe(200)
      expect(response.json<StationSnapshotResponse>().buildings).toContainEqual(
        expect.objectContaining({
          building_type: 'life_support',
          level: 0,
          status: 'constructing',
          slot_index: freeSlot,
        }),
      )
    },
  )
})
