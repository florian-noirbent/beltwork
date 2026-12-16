import type { AuthenticatedSessionResponse, StationSnapshotResponse } from '@beltwork/contracts'
import { eq } from 'drizzle-orm'
import type { FastifyInstance, InjectOptions } from 'fastify'
import { describe, expect, it } from 'vitest'
import { db, pool } from '../db/client.js'
import { asteroid, idempotencyKeys, miningOperations } from '../db/schema.js'
import { recordScan } from '../test/miningFixtures.js'
import { holdStationLock, waitUntilBlockedBy } from '../test/rowLocks.js'
import { getSessionCookiePair } from '../test/sessionCookie.js'
import {
  buildLaunchSupport,
  placeBuilding,
  setStationInventory,
  TEST_UPGRADE_FUNDS,
} from '../test/stationFixtures.js'
import { createTestClock, TEST_CLOCK_START } from '../test/testClock.js'
import { clearTestDatabase } from '../test/testDatabase.js'
import { buildTestServer } from '../test/testServer.js'

/**
 * Route tests of the `Idempotency-Key` header (roadmap item `P1-10`) on the idempotent commands,
 * against the database. The use case is unit-tested in `application/idempotent-command.test.ts`
 * and the header parsing in `http/contract-route.test.ts`.
 */

const runDbTests = process.env.RUN_DB_TESTS === '1'

/** A signed-in player with a station. */
type Pilot = { cookie: string; playerId: string; stationId: string }

async function startPilot(app: FastifyInstance): Promise<Pilot> {
  const started = await app.inject({ method: 'POST', url: '/v1/session/start-now' })
  const cookie = getSessionCookiePair(started.headers['set-cookie'])
  const bootstrap = await app.inject({
    method: 'GET',
    url: '/v1/session/bootstrap',
    headers: { cookie },
  })
  const station = await app.inject({ method: 'GET', url: '/v1/station', headers: { cookie } })
  return {
    cookie,
    playerId: bootstrap.json<AuthenticatedSessionResponse>().profile.id,
    stationId: station.json<StationSnapshotResponse>().id,
  }
}

/**
 * Places mining docks and storage on the pilot's station and adds one asteroid to mine, which the
 * pilot has scanned.
 */
async function prepareLaunch(app: FastifyInstance, pilot: Pilot): Promise<string> {
  await placeBuilding(app, pilot.cookie, 'mining_docks', 1)
  await buildLaunchSupport(app, pilot.cookie)

  const [target] = await db
    .insert(asteroid)
    .values({
      templateId: 'common_chondrite',
      x: 50,
      y: 80,
      remainingUnits: 900,
      seed: 'idempotency-seed',
      isDepleted: false,
    })
    .returning({ id: asteroid.id })
  if (!target) {
    throw new Error('no asteroid inserted')
  }
  await recordScan(pilot.stationId, target.id)
  return target.id
}

function launchRequest(pilot: Pilot, asteroidId: string, key?: string): InjectOptions {
  return {
    method: 'POST',
    url: '/v1/mining/operations',
    headers: { cookie: pilot.cookie, ...(key === undefined ? {} : { 'idempotency-key': key }) },
    payload: { asteroid_id: asteroidId },
  }
}

async function countOperations(stationId: string): Promise<number> {
  const rows = await db
    .select({ id: miningOperations.id })
    .from(miningOperations)
    .where(eq(miningOperations.stationId, stationId))
  return rows.length
}

describe.runIf(runDbTests)('Idempotency-Key on the command routes', () => {
  it('replays a launch: one operation, and the same body as the first response', async () => {
    await clearTestDatabase()
    const clock = createTestClock()
    const app = buildTestServer({ clock })
    const pilot = await startPilot(app)
    const asteroidId = await prepareLaunch(app, pilot)

    const first = await app.inject(launchRequest(pilot, asteroidId, 'launch-1'))
    clock.advance(5_000)
    const second = await app.inject(launchRequest(pilot, asteroidId, 'launch-1'))

    expect(first.statusCode).toBe(200)
    expect(second.statusCode).toBe(200)
    expect(second.body).toBe(first.body)
    expect(await countOperations(pilot.stationId)).toBe(1)

    const [stored] = await db.select().from(idempotencyKeys)
    expect(stored).toMatchObject({
      playerId: pilot.playerId,
      key: 'launch-1',
      route: 'POST /v1/mining/operations',
      createdAt: TEST_CLOCK_START,
    })
    expect(stored?.requestHash).toMatch(/^[0-9a-f]{64}$/)
  })

  it('answers 500 for a key stored before the response gained a required field', async () => {
    // `next_change_at` joined the station snapshot in roadmap item `P3-08`: a body stored before
    // that deploy is no response of the route any more (`docs/route.md`, section on the header).
    await clearTestDatabase()
    const app = buildTestServer({ clock: createTestClock() })
    const pilot = await startPilot(app)
    const asteroidId = await prepareLaunch(app, pilot)
    const first = await app.inject(launchRequest(pilot, asteroidId, 'launch-1'))
    expect(first.statusCode).toBe(200)
    const { next_change_at: nextChangeAt, ...beforeDeploy } = first.json<StationSnapshotResponse>()
    expect(nextChangeAt).not.toBeNull()
    await db.update(idempotencyKeys).set({ responseBody: beforeDeploy })

    const replay = await app.inject(launchRequest(pilot, asteroidId, 'launch-1'))

    expect(replay.statusCode).toBe(500)
    expect(replay.json()).toMatchObject({ error: 'internal_error' })
    expect(await countOperations(pilot.stationId)).toBe(1)
  })

  it('creates one operation for two concurrent launches with one key', async () => {
    await clearTestDatabase()
    const app = buildTestServer()
    const pilot = await startPilot(app)
    const asteroidId = await prepareLaunch(app, pilot)

    // Both requests queue on the station lock, so they truly overlap; the first to get it runs
    // the launch and the second finds its key.
    const holder = await holdStationLock(pilot.stationId)
    const responses = Promise.all([
      app.inject(launchRequest(pilot, asteroidId, 'launch-race')),
      app.inject(launchRequest(pilot, asteroidId, 'launch-race')),
    ])
    await waitUntilBlockedBy(holder.pid, 2)
    await holder.commit()
    const [first, second] = await responses

    expect(first.statusCode).toBe(200)
    expect(second.statusCode).toBe(200)
    expect(second.body).toBe(first.body)
    expect(await countOperations(pilot.stationId)).toBe(1)
  })

  it('refuses a key reused with another body with 422, and runs nothing', async () => {
    await clearTestDatabase()
    const app = buildTestServer()
    const pilot = await startPilot(app)
    const asteroidId = await prepareLaunch(app, pilot)
    const [other] = await db
      .insert(asteroid)
      .values({
        templateId: 'common_chondrite',
        x: 60,
        y: 90,
        remainingUnits: 900,
        seed: 'idempotency-seed-2',
        isDepleted: false,
      })
      .returning({ id: asteroid.id })

    const first = await app.inject(launchRequest(pilot, asteroidId, 'launch-1'))
    const reused = await app.inject(launchRequest(pilot, other?.id ?? '', 'launch-1'))

    expect(first.statusCode).toBe(200)
    expect(reused.statusCode).toBe(422)
    expect(reused.json()).toEqual({ error: 'idempotency_key_reused' })
    expect(await countOperations(pilot.stationId)).toBe(1)
  })

  it('refuses a key reused on another route', async () => {
    await clearTestDatabase()
    const app = buildTestServer()
    const pilot = await startPilot(app)

    // Life support is the building the starting kit pays for.
    const build = await app.inject({
      method: 'POST',
      url: '/v1/station/buildings',
      headers: { cookie: pilot.cookie, 'idempotency-key': 'shared' },
      payload: { building_type: 'life_support', slot_index: 1 },
    })
    const station = build.json<StationSnapshotResponse>()
    const lifeSupport = station.buildings.find(
      (building) => building.building_type === 'life_support',
    )
    const upgrade = await app.inject({
      method: 'PATCH',
      url: `/v1/station/buildings/${lifeSupport?.id ?? ''}`,
      headers: { cookie: pilot.cookie, 'idempotency-key': 'shared' },
      payload: { action: 'upgrade' },
    })

    expect(build.statusCode).toBe(200)
    expect(upgrade.statusCode).toBe(422)
    expect(upgrade.json()).toEqual({ error: 'idempotency_key_reused' })
  })

  it('replays a build and an upgrade instead of refusing or repeating them', async () => {
    await clearTestDatabase()
    const clock = createTestClock()
    const app = buildTestServer({ clock })
    const pilot = await startPilot(app)
    const buildRequest: InjectOptions = {
      method: 'POST',
      url: '/v1/station/buildings',
      headers: { cookie: pilot.cookie, 'idempotency-key': 'build-1' },
      payload: { building_type: 'life_support', slot_index: 1 },
    }

    const build = await app.inject(buildRequest)
    const buildAgain = await app.inject(buildRequest)
    expect(build.statusCode).toBe(200)
    // Without the key the second build is refused: the type exists.
    expect(buildAgain.statusCode).toBe(200)
    expect(buildAgain.body).toBe(build.body)
    // The replay took the cost once.
    const afterReplay = await app.inject({
      method: 'GET',
      url: '/v1/station',
      headers: { cookie: pilot.cookie },
    })
    expect(afterReplay.json<StationSnapshotResponse>().inventory).toEqual(
      build.json<StationSnapshotResponse>().inventory,
    )

    const lifeSupport = build
      .json<StationSnapshotResponse>()
      .buildings.find((building) => building.building_type === 'life_support')
    // The construction finishes first: a building under construction cannot be upgraded. The
    // station then gets the resources of level 2, water included.
    clock.advance(10 * 60_000)
    await setStationInventory(pilot.stationId, { ...TEST_UPGRADE_FUNDS, water: 1_000 })
    const upgradeRequest: InjectOptions = {
      method: 'PATCH',
      url: `/v1/station/buildings/${lifeSupport?.id ?? ''}`,
      headers: { cookie: pilot.cookie, 'idempotency-key': 'upgrade-1' },
      payload: { action: 'upgrade' },
    }
    const upgrade = await app.inject(upgradeRequest)
    // After the upgrade has finished, the same request without its key would start a second one.
    clock.advance(10 * 60_000)
    const upgradeAgain = await app.inject(upgradeRequest)

    expect(upgrade.statusCode).toBe(200)
    expect(upgradeAgain.body).toBe(upgrade.body)
    const current = await app.inject({
      method: 'GET',
      url: '/v1/station',
      headers: { cookie: pilot.cookie },
    })
    const upgraded = current
      .json<StationSnapshotResponse>()
      .buildings.find((building) => building.id === lifeSupport?.id)
    expect(upgraded).toMatchObject({ level: 2, upgrade_finish_at: null })
  })

  it('replays a recall', async () => {
    await clearTestDatabase()
    const app = buildTestServer()
    const pilot = await startPilot(app)
    const asteroidId = await prepareLaunch(app, pilot)
    const launch = await app.inject(launchRequest(pilot, asteroidId))
    const operation = launch.json<StationSnapshotResponse>().active_mining_operations[0]
    const recallRequest: InjectOptions = {
      method: 'PATCH',
      url: `/v1/mining/operations/${operation?.id ?? ''}`,
      headers: { cookie: pilot.cookie, 'idempotency-key': 'recall-1' },
      payload: { action: 'recall' },
    }

    const recall = await app.inject(recallRequest)
    const recallAgain = await app.inject(recallRequest)

    expect(recall.statusCode).toBe(200)
    expect(recallAgain.statusCode).toBe(200)
    expect(recallAgain.body).toBe(recall.body)
  })

  it('stores nothing for a refused command, so a retry with the key runs it', async () => {
    await clearTestDatabase()
    const app = buildTestServer()
    const pilot = await startPilot(app)
    const [target] = await db
      .insert(asteroid)
      .values({
        templateId: 'common_chondrite',
        x: 50,
        y: 80,
        remainingUnits: 900,
        seed: 'idempotency-seed',
        isDepleted: false,
      })
      .returning({ id: asteroid.id })
    await recordScan(pilot.stationId, target?.id ?? '')

    // No mining docks yet: refused, and the key stays unused.
    const refused = await app.inject(launchRequest(pilot, target?.id ?? '', 'launch-1'))
    expect(refused.statusCode).toBe(409)
    expect(await db.select().from(idempotencyKeys)).toEqual([])

    await placeBuilding(app, pilot.cookie, 'mining_docks', 1)
    await buildLaunchSupport(app, pilot.cookie)
    const retried = await app.inject(launchRequest(pilot, target?.id ?? '', 'launch-1'))
    expect(retried.statusCode).toBe(200)
    expect(await countOperations(pilot.stationId)).toBe(1)
  })

  it('keeps the keys of each player apart', async () => {
    await clearTestDatabase()
    const app = buildTestServer()
    const first = await startPilot(app)
    const second = await startPilot(app)
    const build = (pilot: Pilot) =>
      app.inject({
        method: 'POST',
        url: '/v1/station/buildings',
        headers: { cookie: pilot.cookie, 'idempotency-key': 'same-key' },
        payload: { building_type: 'life_support', slot_index: 1 },
      })

    const firstBuild = await build(first)
    const secondBuild = await build(second)

    expect(firstBuild.statusCode).toBe(200)
    expect(secondBuild.statusCode).toBe(200)
    expect(secondBuild.json<StationSnapshotResponse>().id).toBe(second.stationId)
    const keys = await pool.query('select player_id from idempotency_keys order by player_id')
    expect(keys.rows.map((row: { player_id: string }) => row.player_id).sort()).toEqual(
      [first.playerId, second.playerId].sort(),
    )
  })

  it('runs every request without a key, as before', async () => {
    await clearTestDatabase()
    const app = buildTestServer()
    const pilot = await startPilot(app)
    const asteroidId = await prepareLaunch(app, pilot)

    const first = await app.inject(launchRequest(pilot, asteroidId))
    // The docks have one rig at level 1: the repeated launch runs again and is refused.
    const second = await app.inject(launchRequest(pilot, asteroidId))

    expect(first.statusCode).toBe(200)
    expect(second.statusCode).toBe(409)
    expect(second.json()).toEqual({ error: 'no_available_mining_rig' })
    expect(await db.select().from(idempotencyKeys)).toEqual([])
  })
})
