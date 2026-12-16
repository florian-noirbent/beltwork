import type { StationSnapshotResponse } from '@beltwork/contracts'
import { STATION_CONDITION_HOLD_MS } from '@beltwork/domain'
import { parseGameCatalog } from '@beltwork/game-config'
import { and, eq } from 'drizzle-orm'
import type { FastifyInstance } from 'fastify'
import { describe, expect, it } from 'vitest'
import { db, pool } from '../db/client.js'
import { STATION_WAKE_EVENT_TYPE } from '../application/ports/station-wake-schedule.js'
import { asteroid, domainEvents, miningOperations, stationInventory } from '../db/schema.js'
import { recordScan } from '../test/miningFixtures.js'
import { processDueDomainEventsOnce } from '../services/domain-events.service.js'
import { getSessionCookiePair } from '../test/sessionCookie.js'
import {
  buildLaunchSupport,
  buildReactor,
  buildStorage,
  placeBuilding,
} from '../test/stationFixtures.js'
import { createTestClock } from '../test/testClock.js'
import { testGameCatalog } from '../test/testGameConfig.js'
import { clearTestDatabase } from '../test/testDatabase.js'
import { buildTestServerWithServices } from '../test/testServer.js'
import { apiGameConfigFromCatalog } from '../game-config.js'

/**
 * Power and water on a mining launch (roadmap item `P4-03`, ADR-0007, sections 4, 6 and 10): while
 * `station_constraints.launch_power_check` is on, as in the repository config, a launch is refused
 * with `409 insufficient_power` when the station generates less than its buildings other than the
 * factories draw with the new rig away. A reactor burns water, and a dry reactor gives its baseline,
 * which carries the launch. Each rig away draws power of its own (roadmap item `P5-07`), so a dry
 * station may be refused a second rig while the check is on, and is not while it is off.
 */

const runDbTests = process.env.RUN_DB_TESTS === '1'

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
async function insertAsteroidAt(pilot: Pilot, seed = 'power-seed'): Promise<string> {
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

/**
 * A dry station that can run two rigs: the docks at their highest level, which has several rig
 * slots and draws most, with storage, a reactor, life support and the scanner at level 1, and no
 * water, so the reactor gives its baseline. Two scanned asteroids at the station.
 */
async function dryStationWithTwoTargets(app: FastifyInstance): Promise<{
  pilot: Pilot
  targets: [string, string]
}> {
  const pilot = await startPilot(app)
  const targets: [string, string] = [
    await insertAsteroidAt(pilot, 'power-seed-1'),
    await insertAsteroidAt(pilot, 'power-seed-2'),
  ]
  const docks = testGameCatalog.buildingsById.get('mining_docks')
  await placeBuilding(app, pilot.cookie, 'mining_docks', 1, docks?.max_level ?? 1)
  await buildLaunchSupport(app, pilot.cookie)
  await placeBuilding(app, pilot.cookie, 'life_support', 4)
  await placeBuilding(app, pilot.cookie, 'scanner_survey', 5)
  await db
    .delete(stationInventory)
    .where(
      and(
        eq(stationInventory.stationId, pilot.station.id),
        eq(stationInventory.resourceKey, 'water'),
      ),
    )
  return { pilot, targets }
}

describe('power and water on a mining launch', () => {
  it.runIf(runDbTests)(
    'refuses a dry station a second rig with 409 insufficient_power, from the draw of each rig (P5-07)',
    async () => {
      await clearTestDatabase()
      const { app } = buildTestServerWithServices({ checkReadiness: async () => {} })
      const { pilot, targets } = await dryStationWithTwoTargets(app)

      expect((await launch(app, pilot, targets[0])).statusCode).toBe(200)
      const refused = await launch(app, pilot, targets[1])
      expect(refused.statusCode).toBe(409)
      expect(refused.json()).toEqual({ error: 'insufficient_power' })
      expect(
        await countRows(
          'select count(*)::integer as count from mining_operations where station_id = $1',
          pilot.station.id,
        ),
      ).toBe(1)
    },
  )

  it.runIf(runDbTests)(
    'launches the second rig of a dry station while launch_power_check is false (P5-07)',
    async () => {
      await clearTestDatabase()
      const config = testGameCatalog.config
      const unchecked = apiGameConfigFromCatalog(
        parseGameCatalog({
          ...config,
          buildings: {
            ...config.buildings,
            station_constraints: {
              ...config.buildings.station_constraints,
              launch_power_check: false,
            },
          },
        }),
      )
      const { app } = buildTestServerWithServices({ checkReadiness: async () => {}, ...unchecked })
      const { pilot, targets } = await dryStationWithTwoTargets(app)

      expect((await launch(app, pilot, targets[0])).statusCode).toBe(200)
      expect((await launch(app, pilot, targets[1])).statusCode).toBe(200)
    },
  )

  it.runIf(runDbTests)(
    'refuses a launch with 409 insufficient_power while the station has no reactor, and sends no rig',
    async () => {
      await clearTestDatabase()
      const { app } = buildTestServerWithServices({ checkReadiness: async () => {} })
      const pilot = await startPilot(app)
      const asteroidId = await insertAsteroidAt(pilot)
      await buildDocks(app, pilot)
      await buildStorage(app, pilot.cookie)

      const refused = await launch(app, pilot, asteroidId)
      expect(refused.statusCode).toBe(409)
      expect(refused.json()).toEqual({ error: 'insufficient_power' })
      expect(
        await countRows(
          'select count(*)::integer as count from mining_operations where station_id = $1',
          pilot.station.id,
        ),
      ).toBe(0)

      await buildReactor(app, pilot.cookie)
      expect((await launch(app, pilot, asteroidId)).statusCode).toBe(200)
    },
  )

  it.runIf(runDbTests)('burns the water of the reactor at its rate, to the unit', async () => {
    await clearTestDatabase()
    const clock = createTestClock()
    const { app } = buildTestServerWithServices({ checkReadiness: async () => {}, clock })
    const pilot = await startPilot(app)
    await buildLaunchSupport(app, pilot.cookie)
    const before = (await inventoryOf(app, pilot)).get('water') ?? 0

    // 0.002 units per second for 1 000 seconds.
    clock.advance(1_000_000)
    expect((await inventoryOf(app, pilot)).get('water')).toBe(before - 2)
  })

  it.runIf(runDbTests)('launches with a dry reactor, which gives its baseline', async () => {
    await clearTestDatabase()
    const { app } = buildTestServerWithServices({ checkReadiness: async () => {} })
    const pilot = await startPilot(app)
    const asteroidId = await insertAsteroidAt(pilot)
    await buildDocks(app, pilot)
    await buildLaunchSupport(app, pilot.cookie)
    await db
      .delete(stationInventory)
      .where(
        and(
          eq(stationInventory.stationId, pilot.station.id),
          eq(stationInventory.resourceKey, 'water'),
        ),
      )

    expect((await launch(app, pilot, asteroidId)).statusCode).toBe(200)
  })

  it.runIf(runDbTests)(
    'moves the next change of a dry station to the end of its dry warning and then to the new dry instant when a rig brings water home',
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
      const waterRow = and(
        eq(stationInventory.stationId, pilot.station.id),
        eq(stationInventory.resourceKey, 'water'),
      )
      const wakeRow = and(
        eq(domainEvents.stationId, pilot.station.id),
        eq(domainEvents.eventType, STATION_WAKE_EVENT_TYPE),
      )
      await db.delete(stationInventory).where(waterRow)

      // The launch settles the station: it is dry, so only the rig's arrival wakes it.
      expect((await launch(app, pilot, asteroidId)).statusCode).toBe(200)
      const [launched] = await db
        .select({ phaseFinishAt: miningOperations.phaseFinishAt })
        .from(miningOperations)
        .where(eq(miningOperations.stationId, pilot.station.id))
      expect(
        (await db.select({ dueAt: domainEvents.dueAt }).from(domainEvents).where(wakeRow)).map(
          (row) => row.dueAt.getTime(),
        ),
      ).toEqual([launched?.phaseFinishAt?.getTime()])

      // Arrival, end of mining, return: the trip ends within 10 minutes, and its 45 units of water
      // last 6.25 hours from the return on. Each run settles at the due time of the wake row, which
      // then moves to the next phase end, so the worker runs until the rig is home.
      clock.advance(600_000)
      const completedOperation = async () => {
        const [row] = await db
          .select({ completedAt: miningOperations.completedAt })
          .from(miningOperations)
          .where(eq(miningOperations.stationId, pilot.station.id))
        return row
      }
      for (let run = 0; run < 5 && !(await completedOperation())?.completedAt; run += 1) {
        await processDueDomainEventsOnce(services)
      }

      const operation = await completedOperation()
      const [water] = await db
        .select({ amount: stationInventory.amount })
        .from(stationInventory)
        .where(waterRow)
      const [wake] = await db
        .select({ dueAt: domainEvents.dueAt })
        .from(domainEvents)
        .where(wakeRow)
      if (!operation?.completedAt || !water) {
        throw new Error('the rig did not come home with water')
      }
      expect(water.amount).toBeGreaterThan(0)
      // The reactor burns 0.002 water per second from the return on: 500 000 ms per unit. The
      // water that the return brought ended the station's dry condition, whose record closes, with
      // its entry, at the end of its hold (roadmap item P4-07): that is the next change, which a
      // read sends, and the wake. The new dry instant comes after it.
      const dryAt = operation.completedAt.getTime() + water.amount * 500_000
      const closeAt = operation.completedAt.getTime() + STATION_CONDITION_HOLD_MS
      expect(dryAt).toBeGreaterThan(closeAt)
      const station = await app.inject({
        method: 'GET',
        url: '/v1/station',
        headers: { cookie: pilot.cookie },
      })
      expect(station.json<StationSnapshotResponse>().next_change_at).toBe(
        new Date(closeAt).toISOString(),
      )
      expect(wake?.dueAt).toEqual(new Date(closeAt))

      // Once the record has closed, the next change is the new dry instant, whose warning is a
      // wake too.
      clock.set(new Date(closeAt))
      const later = await app.inject({
        method: 'GET',
        url: '/v1/station',
        headers: { cookie: pilot.cookie },
      })
      expect(later.json<StationSnapshotResponse>().next_change_at).toBe(
        new Date(dryAt).toISOString(),
      )
    },
  )
})
