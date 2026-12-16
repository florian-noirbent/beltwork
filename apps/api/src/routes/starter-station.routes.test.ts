import type { StationSnapshotResponse } from '@beltwork/contracts'
import { and, eq } from 'drizzle-orm'
import type { FastifyInstance } from 'fastify'
import { describe, expect, it } from 'vitest'
import { STATION_WAKE_EVENT_TYPE } from '../application/ports/station-wake-schedule.js'
import { db } from '../db/client.js'
import { asteroid, domainEvents } from '../db/schema.js'
import { getSessionCookiePair } from '../test/sessionCookie.js'
import { createTestClock, TEST_CLOCK_START, type TestClock } from '../test/testClock.js'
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

type Pilot = {
  app: FastifyInstance
  clock: TestClock
  cookie: string
  station: StationSnapshotResponse
}

async function readStation(app: FastifyInstance, cookie: string): Promise<StationSnapshotResponse> {
  const response = await app.inject({ method: 'GET', url: '/v1/station', headers: { cookie } })
  expect(response.statusCode).toBe(200)
  return response.json<StationSnapshotResponse>()
}

async function startPilot(): Promise<Pilot> {
  await clearTestDatabase()
  const clock = createTestClock()
  const app = buildTestServer({ ...repositoryGameConfig, checkReadiness: async () => {}, clock })
  const started = await app.inject({ method: 'POST', url: '/v1/session/start-now' })
  const cookie = getSessionCookiePair(started.headers['set-cookie'])
  return { app, clock, cookie, station: await readStation(app, cookie) }
}

/** Water of a snapshot, 0 when it holds none. */
function waterOf(station: StationSnapshotResponse): number {
  return station.inventory.find((line) => line.resource_key === 'water')?.amount ?? 0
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
          upgrade_started_at: null,
          upgrade_finish_at: null,
          slot_index: startup.slot_index,
          factory_job: null,
          // The level an upgrade reaches; its cost and time are tested with the snapshot.
          next_level: expect.objectContaining({ level: startup.level + 1 }) as unknown,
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

  it.runIf(runDbTests)('lets a new station scan an asteroid and launch a rig at once', async () => {
    const pilot = await startPilot()
    const asteroidId = await insertAsteroidAt(pilot.station)

    // The pre-built core includes the scanner (decision D18), so the station can scan at once.
    const scan = await pilot.app.inject({
      method: 'POST',
      url: `/v1/asteroids/${asteroidId}/scan`,
      headers: { cookie: pilot.cookie },
    })
    expect(scan.statusCode, scan.body).toBe(200)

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

  it.runIf(runDbTests)(
    'burns the water of the startup reactor from the creation instant and refreshes when it is dry',
    async () => {
      const pilot = await startPilot()
      const reactor = repositoryGameConfig.catalog.buildingsById.get('fusion_reactor')
      const waterPerSec = reactor?.operational_rules?.consumes_per_sec?.water
      if (waterPerSec === undefined) {
        throw new Error('the reactor of the config burns no water')
      }
      // The core has one burner, the reactor: life support is not part of it.
      expect(
        newStation.startup_buildings
          .map((startup) => startup.building_id)
          .filter(
            (id) =>
              repositoryGameConfig.catalog.buildingsById.get(id)?.operational_rules
                ?.consumes_per_sec !== undefined,
          ),
      ).toEqual(['fusion_reactor'])
      const startingWater = waterOf(pilot.station)

      // The snapshot of the first read, at the creation instant, names the dry instant as its next
      // change. The burn is quiet (roadmap item P3-08): nothing outside the station sees the
      // reactor run dry and it writes no journal entry. The instant lies beyond the wake
      // look-ahead (`wakeWindowEnd`), so the station's wake row waits for it.
      const dryAt = new Date(TEST_CLOCK_START.getTime() + (startingWater / waterPerSec) * 1000)
      expect(pilot.station.next_change_at).toBe(dryAt.toISOString())
      const wakes = await db
        .select({ dueAt: domainEvents.dueAt })
        .from(domainEvents)
        .where(
          and(
            eq(domainEvents.stationId, pilot.station.id),
            eq(domainEvents.eventType, STATION_WAKE_EVENT_TYPE),
          ),
        )
      expect(wakes).toEqual([{ dueAt: dryAt }])

      pilot.clock.advance(10 * 60_000)

      // The unit that has started to burn has left the inventory (ADR-0007, section 6).
      expect(waterOf(await readStation(pilot.app, pilot.cookie))).toBe(
        startingWater - Math.ceil(waterPerSec * 600),
      )
    },
  )
})
