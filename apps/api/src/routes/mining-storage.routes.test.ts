import type { StationSnapshotResponse } from '@beltwork/contracts'
import { allocateResourceBreakdown } from '@beltwork/domain'
import { and, eq, ne } from 'drizzle-orm'
import type { FastifyInstance } from 'fastify'
import { describe, expect, it } from 'vitest'
import { db, pool } from '../db/client.js'
import { asteroid, miningOperations, stationInventory } from '../db/schema.js'
import { recordScan } from '../test/miningFixtures.js'
import { processDueDomainEventsOnce } from '../services/domain-events.service.js'
import { asteroidCompositionForTemplate } from '../services/mining-config.service.js'
import { getSessionCookiePair } from '../test/sessionCookie.js'
import {
  buildLaunchSupport,
  buildReactor,
  buildStorage,
  placeBuilding,
} from '../test/stationFixtures.js'
import { createTestClock } from '../test/testClock.js'
import { clearTestDatabase } from '../test/testDatabase.js'
import { testGameCatalog, testRigCargoUnits } from '../test/testGameConfig.js'
import { buildTestServerWithServices } from '../test/testServer.js'

/**
 * The storage capacity on a mining launch (roadmap item `P4-02`, ADR-0007, section 8): a launch is
 * refused with `409 storage_full` while the station is over capacity, and a rig that is already out
 * brings its cargo in full, above capacity too.
 */

const runDbTests = process.env.RUN_DB_TESTS === '1'

/** Metals that fill storage at level 1 on their own: 7 500 * 8 000 cm3 = 60 000 000 cm3. */
const METALS_FILLING_STORAGE = 7_500

type Pilot = { cookie: string; station: StationSnapshotResponse }

async function startPilot(app: FastifyInstance): Promise<Pilot> {
  const started = await app.inject({ method: 'POST', url: '/v1/session/start-now' })
  const cookie = getSessionCookiePair(started.headers['set-cookie'])
  const station = await app.inject({ method: 'GET', url: '/v1/station', headers: { cookie } })
  return { cookie, station: station.json<StationSnapshotResponse>() }
}

async function buildDocks(app: FastifyInstance, pilot: Pilot): Promise<void> {
  await placeBuilding(app, pilot.cookie, 'mining_docks', 1)
}

/** An asteroid of 300 units at the station's position, so a trip is short, scanned by the pilot. */
async function insertAsteroidAt(pilot: Pilot, seed = 'storage-seed'): Promise<string> {
  const [target] = await db
    .insert(asteroid)
    .values({
      templateId: 'common_chondrite',
      x: pilot.station.x,
      y: pilot.station.y,
      remainingUnits: 300,
      seed,
      isDepleted: false,
    })
    .returning({ id: asteroid.id })
  if (!target) {
    throw new Error('no asteroid inserted')
  }
  await recordScan(pilot.station.id, target.id)
  return target.id
}

function launch(app: FastifyInstance, pilot: Pilot, asteroidId: string) {
  return app.inject({
    method: 'POST',
    url: '/v1/mining/operations',
    headers: { cookie: pilot.cookie },
    payload: { asteroid_id: asteroidId },
  })
}

/** Sets the amount of metals the station holds, as if production had filled the storage. */
async function setMetals(pilot: Pilot, amount: number): Promise<void> {
  await db
    .update(stationInventory)
    .set({ amount })
    .where(
      and(
        eq(stationInventory.stationId, pilot.station.id),
        eq(stationInventory.resourceKey, 'metals'),
      ),
    )
}

async function inventoryOf(app: FastifyInstance, pilot: Pilot): Promise<Map<string, number>> {
  const response = await app.inject({
    method: 'GET',
    url: '/v1/station',
    headers: { cookie: pilot.cookie },
  })
  return new Map(
    response
      .json<StationSnapshotResponse>()
      .inventory.map((line) => [line.resource_key, line.amount] as const),
  )
}

async function countRows(sql: string, ...params: string[]): Promise<number> {
  const result = await pool.query<{ count: number }>(sql, params)
  return result.rows[0]?.count ?? 0
}

describe('storage capacity on a mining launch', () => {
  it.runIf(runDbTests)(
    'refuses a launch with 409 storage_full while the station is over capacity, and sends no rig',
    async () => {
      await clearTestDatabase()
      const { app } = buildTestServerWithServices({ checkReadiness: async () => {} })
      const pilot = await startPilot(app)
      const asteroidId = await insertAsteroidAt(pilot)
      await buildDocks(app, pilot)
      await buildReactor(app, pilot.cookie)

      // Without storage the station has no capacity, and its starting kit is over it.
      const refused = await launch(app, pilot, asteroidId)

      expect(refused.statusCode).toBe(409)
      expect(refused.json()).toEqual({ error: 'storage_full' })
      expect(
        await countRows(
          'select count(*)::integer as count from mining_operations where station_id = $1',
          pilot.station.id,
        ),
      ).toBe(0)
      expect(
        await countRows(
          `select count(*)::integer as count from domain_events
           where event_type = 'station.mining.rig.arrived.v1'`,
        ),
      ).toBe(0)

      await buildStorage(app, pilot.cookie)
      expect((await launch(app, pilot, asteroidId)).statusCode).toBe(200)
    },
  )

  it.runIf(runDbTests)('launches when the station is exactly full', async () => {
    await clearTestDatabase()
    const { app } = buildTestServerWithServices({ checkReadiness: async () => {} })
    const pilot = await startPilot(app)
    const asteroidId = await insertAsteroidAt(pilot)
    await buildDocks(app, pilot)
    await buildLaunchSupport(app, pilot.cookie)

    // Keep only metals, exactly at capacity.
    await db
      .delete(stationInventory)
      .where(
        and(
          eq(stationInventory.stationId, pilot.station.id),
          ne(stationInventory.resourceKey, 'metals'),
        ),
      )
    await setMetals(pilot, METALS_FILLING_STORAGE)
    expect((await launch(app, pilot, asteroidId)).statusCode).toBe(200)
  })

  it.runIf(runDbTests)(
    'adds the full cargo of a rig that was already out above capacity, and refuses the next launch',
    async () => {
      await clearTestDatabase()
      const clock = createTestClock()
      const { app, services } = buildTestServerWithServices({
        checkReadiness: async () => {},
        clock,
      })
      const pilot = await startPilot(app)
      const asteroidId = await insertAsteroidAt(pilot)
      await buildDocks(app, pilot)
      await buildLaunchSupport(app, pilot.cookie)

      const launched = await launch(app, pilot, asteroidId)
      expect(launched.statusCode).toBe(200)
      const operationId = launched.json<StationSnapshotResponse>().active_mining_operations[0]?.id
      await setMetals(pilot, METALS_FILLING_STORAGE)
      const before = await inventoryOf(app, pilot)

      // Arrival, end of mining, return: the trip ends within 21 minutes.
      for (const step of [600_000, 600_000, 60_000]) {
        clock.advance(step)
        await processDueDomainEventsOnce(services)
      }

      const [operation] = await db
        .select({ quantity: miningOperations.quantity, completedAt: miningOperations.completedAt })
        .from(miningOperations)
        .where(eq(miningOperations.id, operationId ?? ''))
      expect(operation?.completedAt).not.toBeNull()
      const composition = asteroidCompositionForTemplate(testGameCatalog, 'common_chondrite')
      if (!composition) {
        throw new Error('missing_common_chondrite_composition')
      }
      const cargo = allocateResourceBreakdown(operation?.quantity ?? 0, composition)
      expect(operation?.quantity).toBe(testRigCargoUnits())

      const after = await inventoryOf(app, pilot)
      // The reactor burns 0.002 water per second over the 1 260 seconds of the trip, 2.52 units.
      // The unit that has started to burn has left the inventory (ADR-0007, section 6), so 3.
      const burned = new Map([['water', 3]])
      for (const [resourceKey, units] of cargo) {
        expect(after.get(resourceKey), resourceKey).toBe(
          (before.get(resourceKey) ?? 0) + units - (burned.get(resourceKey) ?? 0),
        )
      }

      // The first asteroid is depleted now, so the next launch aims at another one.
      const refused = await launch(app, pilot, await insertAsteroidAt(pilot, 'storage-seed-2'))
      expect(refused.statusCode).toBe(409)
      expect(refused.json()).toEqual({ error: 'storage_full' })
    },
  )
})
