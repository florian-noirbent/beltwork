import { weekOf } from '@beltwork/domain'
import { drizzle } from 'drizzle-orm/node-postgres'
import { describe, expect, it } from 'vitest'
import { pool } from '../db/client.js'
import { asteroid, players, scannedAsteroids, stations } from '../db/schema.js'
import { ensureTestWeek, insertIssuingHubs } from '../test/contractFixtures.js'
import { createTestServices } from '../test/createTestServices.js'
import { TEST_CLOCK_START } from '../test/testClock.js'
import { clearTestDatabase } from '../test/testDatabase.js'
import { testGameCatalog, testGameConfig } from '../test/testGameConfig.js'
import {
  getMapSnapshot,
  readMapHubs,
  toMapAsteroid,
  toMapCycler,
  type MapAsteroidRow,
  type MapReadServices,
} from './map.service.js'

const templateById = testGameConfig.catalog.asteroidTemplatesById

function asteroidRow(overrides: Partial<MapAsteroidRow> = {}): MapAsteroidRow {
  return {
    id: '00000000-0000-4000-8000-000000000001',
    x: 10,
    y: -20,
    templateId: 'metal_rich',
    scannedRemainingUnits: null,
    scannedAt: null,
    ...overrides,
  }
}

describe('toMapAsteroid', () => {
  it('shows only the position of an asteroid the reader has not scanned', () => {
    expect(toMapAsteroid(asteroidRow(), templateById, null)).toEqual({
      id: '00000000-0000-4000-8000-000000000001',
      x: 10,
      y: -20,
      is_scanned: false,
      in_scan_range: false,
    })
  })

  it('adds the scan snapshot and the template of a scanned asteroid', () => {
    const template = templateById.get('metal_rich')
    expect(
      toMapAsteroid(
        asteroidRow({
          scannedRemainingUnits: 0,
          scannedAt: new Date('2026-12-15T08:00:00.000Z'),
        }),
        templateById,
        null,
      ),
    ).toEqual({
      id: '00000000-0000-4000-8000-000000000001',
      x: 10,
      y: -20,
      is_scanned: true,
      in_scan_range: false,
      name: template?.name,
      yield_multiplier: template?.yield_multiplier,
      composition: template?.composition,
      template_id: 'metal_rich',
      scanned_remaining_units: 0,
      scanned_at: '2026-12-15T08:00:00.000Z',
    })
  })

  it('leaves the template fields out when the template is no longer in the config', () => {
    const entry = toMapAsteroid(
      asteroidRow({
        templateId: 'retired_template',
        scannedRemainingUnits: 5,
        scannedAt: new Date('2026-12-15T08:00:00.000Z'),
      }),
      templateById,
      null,
    )

    expect(entry).toMatchObject({ is_scanned: true, template_id: 'retired_template' })
    expect(JSON.parse(JSON.stringify(entry))).not.toHaveProperty('name')
    expect(JSON.parse(JSON.stringify(entry))).not.toHaveProperty('yield_multiplier')
    expect(JSON.parse(JSON.stringify(entry))).not.toHaveProperty('composition')
  })
})

describe('readMapHubs', () => {
  const configuredHubs = testGameCatalog.config.hubs.hubs
  // The hubs come from the config: the reader touches no other service.
  const services = { catalog: testGameCatalog } as MapReadServices
  const scope = { playerId: '00000000-0000-4000-8000-000000000001', at: TEST_CLOCK_START.getTime() }

  it('reads every configured hub in config order, with its name, operator and position', async () => {
    const hubs = await readMapHubs(services, { ...scope, area: null })

    expect(hubs).toEqual(
      configuredHubs.map(({ id, name, operator, x, y }) => ({ id, name, operator, x, y })),
    )
  })

  it('keeps only the hubs inside the area, its edges included', async () => {
    const [first] = configuredHubs
    const edgeArea = { min_x: first.x, max_x: first.x + 1, min_y: first.y - 1, max_y: first.y }
    const pastEdgeArea = { min_x: first.x + 1, max_x: first.x + 2, min_y: first.y, max_y: first.y }

    expect(
      (await readMapHubs(services, { ...scope, area: edgeArea })).map((hub) => hub.id),
    ).toEqual([first.id])
    expect(await readMapHubs(services, { ...scope, area: pastEdgeArea })).toEqual([])
  })
})

describe('toMapCycler', () => {
  it("states the week's id, times and stored path, and no position", () => {
    const week = weekOf(Date.parse('2027-01-06T12:00:00.000Z'))
    const path = { entry: { x: 0, y: 3000.25 }, exit: { x: 10_000, y: 6000 } }

    expect(toMapCycler({ id: 'week-1', ...week, path })).toEqual({
      week_id: 'week-1',
      opens_at: '2027-01-04T00:00:00.000Z',
      closes_at: '2027-01-11T00:00:00.000Z',
      path,
    })
  })
})

/**
 * Builds the services of a map read on a database client that counts the queries it sends.
 *
 * @returns The services and a function that returns the number of queries sent so far.
 */
function countingServices() {
  let queryCount = 0
  const countingDb = drizzle({
    client: pool,
    logger: {
      logQuery: () => {
        queryCount += 1
      },
    },
  })

  return {
    services: createTestServices({ db: countingDb }),
    queryCount: () => queryCount,
  }
}

const STATION_COUNT = 500
const ASTEROID_COUNT = 2_000
const SCANNED_COUNT = 300
/** Rows per insert, well under the PostgreSQL limit of 65,535 parameters per statement. */
const INSERT_CHUNK = 500

/** Position of the row at `index` on a 100 by `count / 100` grid with a step of 50 map units. */
function gridPoint(index: number) {
  return { x: (index % 100) * 50, y: Math.floor(index / 100) * 50 }
}

async function insertInChunks<Row>(rows: Row[], insert: (chunk: Row[]) => Promise<unknown>) {
  for (let start = 0; start < rows.length; start += INSERT_CHUNK) {
    await insert(rows.slice(start, start + INSERT_CHUNK))
  }
}

/**
 * Seeds 500 players with a station each, 2,000 live asteroids and 10 depleted ones, and scans of
 * the first 300 live asteroids by the first player.
 *
 * @returns The id of the first player, the reader of the tests.
 */
async function seedLargeWorld(): Promise<string> {
  const { db } = createTestServices()
  const playerRows = await db
    .insert(players)
    .values(
      Array.from({ length: STATION_COUNT }, (_, index) => ({
        displayName: `Pilot ${index}`,
        authType: 'guest' as const,
      })),
    )
    .returning({ id: players.id })

  await insertInChunks(
    playerRows.map((player, index) => ({ playerId: player.id, ...gridPoint(index) })),
    (chunk) => db.insert(stations).values(chunk),
  )

  const asteroidValues = Array.from({ length: ASTEROID_COUNT + 10 }, (_, index) => ({
    templateId: 'metal_rich',
    ...gridPoint(index),
    remainingUnits: 1_000,
    seed: `seed-${index}`,
    isDepleted: index >= ASTEROID_COUNT,
  }))
  const asteroidIds: string[] = []
  for (let start = 0; start < asteroidValues.length; start += INSERT_CHUNK) {
    const inserted = await db
      .insert(asteroid)
      .values(asteroidValues.slice(start, start + INSERT_CHUNK))
      .returning({ id: asteroid.id })
    asteroidIds.push(...inserted.map((row) => row.id))
  }

  const [reader, otherPlayer] = playerRows
  const scannedAt = new Date('2026-12-15T08:00:00.000Z')
  await insertInChunks(
    asteroidIds.slice(0, SCANNED_COUNT).flatMap((asteroidId) => [
      { playerId: reader.id, asteroidId, remainingUnits: 900, scannedAt, updatedAt: scannedAt },
      // Another player's scans must neither show nor duplicate rows for the reader.
      { playerId: otherPlayer.id, asteroidId, remainingUnits: 1, scannedAt, updatedAt: scannedAt },
    ]),
    (chunk) => db.insert(scannedAsteroids).values(chunk),
  )

  return reader.id
}

/**
 * Creates the contract week of the test clock, as the bootstrap would, so that the map's cycler
 * reader finds its row and creates nothing.
 */
async function seedCurrentWeek(): Promise<void> {
  await insertIssuingHubs()
  await ensureTestWeek(weekOf(TEST_CLOCK_START.getTime()))
}

/**
 * The statements of a map read whose contract week has a row: one query each for the stations, the
 * asteroids and the scan area, and for the cycler the `begin`, the read of the week and the
 * `commit` of its transaction.
 */
const QUERIES_PER_MAP_READ = 6

describe.runIf(process.env.RUN_DB_TESTS === '1')('getMapSnapshot at scale', () => {
  it('reads 500 stations, 2,000 asteroids and the scan area with one query each, the cycler in one transaction, and the hubs with none', async () => {
    await clearTestDatabase()
    const playerId = await seedLargeWorld()
    await seedCurrentWeek()
    const { services, queryCount } = countingServices()

    const snapshot = await getMapSnapshot(services, {
      playerId,
      area: null,
      at: TEST_CLOCK_START.getTime(),
    })

    expect(queryCount()).toBe(QUERIES_PER_MAP_READ)
    expect(snapshot.cycler?.opens_at).toBe(
      new Date(weekOf(TEST_CLOCK_START.getTime()).opensAt).toISOString(),
    )
    expect(snapshot.hubs).toHaveLength(testGameCatalog.config.hubs.hubs.length)
    expect(snapshot.stations).toHaveLength(STATION_COUNT)
    expect(new Set(snapshot.stations.map((station) => station.name)).size).toBe(STATION_COUNT)
    expect(snapshot.asteroids).toHaveLength(ASTEROID_COUNT)
    const scanned = snapshot.asteroids.filter((entry) => entry.is_scanned)
    expect(scanned).toHaveLength(SCANNED_COUNT)
    expect(scanned.every((entry) => entry.scanned_remaining_units === 900)).toBe(true)
  })

  it('reads only the stations and asteroids inside a bounding box, bounds included', async () => {
    await clearTestDatabase()
    const playerId = await seedLargeWorld()
    const { services, queryCount } = countingServices()
    await seedCurrentWeek()
    const area = { min_x: 100, max_x: 200, min_y: 0, max_y: 50 }

    const snapshot = await getMapSnapshot(services, {
      playerId,
      area,
      at: TEST_CLOCK_START.getTime(),
    })

    expect(queryCount()).toBe(QUERIES_PER_MAP_READ)
    // The box does not cut the cycler, which crosses the whole map.
    expect(snapshot.cycler).not.toBeNull()
    // x in {100, 150, 200} and y in {0, 50}: six grid points, each with a station and an asteroid.
    const expectedPoints = [100, 150, 200].flatMap((x) => [0, 50].map((y) => `${x},${y}`))
    const pointsOf = (entries: { x: number; y: number }[]) =>
      entries.map((entry) => `${entry.x},${entry.y}`).sort()
    expect(pointsOf(snapshot.stations)).toEqual([...expectedPoints].sort())
    expect(pointsOf(snapshot.asteroids)).toEqual([...expectedPoints].sort())
    expect(snapshot.world_bounds).toEqual({
      min_x: services.catalog.config.map.world_bounds.min_x,
      max_x: services.catalog.config.map.world_bounds.max_x,
      min_y: services.catalog.config.map.world_bounds.min_y,
      max_y: services.catalog.config.map.world_bounds.max_y,
    })
  })
})
