import { distanceUnits } from '@beltwork/domain'
import { and, asc, eq, sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { db, pool } from '../db/client.js'
import { asteroid, domainEvents, players } from '../db/schema.js'
import { mapRules } from '../map/config.js'
import { createTestServices } from '../test/createTestServices.js'
import { insertMiningAsteroid, launchRig, seedMiningStation } from '../test/miningFixtures.js'
import { createTestClock, TEST_CLOCK_START } from '../test/testClock.js'
import { clearTestDatabase } from '../test/testDatabase.js'
import { testCatalogWithStationScanGuarantee, testGameCatalog } from '../test/testGameConfig.js'
import type { AppServices } from '../types/api.js'
import {
  ASTEROID_BELT_TOP_UP_EVENT_TYPE,
  asteroidBeltTopUpSeed,
  describeAsteroidBeltReport,
  ensureAsteroidBeltTopUpScheduled,
  requestAsteroidBeltTopUp,
  topUpAsteroidBelt,
  topUpAsteroidBeltInTransaction,
} from './asteroid-belt.service.js'
import { processDueDomainEventById } from './domain-events.service.js'
import { createStationForPlayer } from './station.service.js'

const runDbTests = process.env.RUN_DB_TESTS === '1'

const T0 = TEST_CLOCK_START.getTime()
const mapConfig = mapRules(testGameCatalog)
const target = mapConfig.asteroidSpawnRules.targetNonDepletedAsteroids
const intervalMs = mapConfig.asteroidSpawnRules.topUpIntervalMs

/** Without its id, in a stable order. */
function snapshotGeneratedAsteroids() {
  return db
    .select({
      templateId: asteroid.templateId,
      x: asteroid.x,
      y: asteroid.y,
      remainingUnits: asteroid.remainingUnits,
      createdAt: asteroid.createdAt,
    })
    .from(asteroid)
    .orderBy(asc(asteroid.x), asc(asteroid.y))
}

async function countNonDepleted(): Promise<number> {
  const [row] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(asteroid)
    .where(eq(asteroid.isDepleted, false))
  return row?.count ?? 0
}

/** Oldest due first. */
function selectBeltEvents() {
  return db
    .select()
    .from(domainEvents)
    .where(eq(domainEvents.eventType, ASTEROID_BELT_TOP_UP_EVENT_TYPE))
    .orderBy(asc(domainEvents.dueAt), asc(domainEvents.idempotencyKey))
}

/** As launches that took their last units would. */
async function depleteAsteroids(count: number): Promise<void> {
  await db.execute(
    sql`update asteroid set is_depleted = true, remaining_units = 0 where id in (select id from asteroid where is_depleted = false order by id limit ${count})`,
  )
}

/** Around (0, 0), far from the point (9000, 9000), without the placement rules. */
async function fillCornerBelt(): Promise<void> {
  await db.insert(asteroid).values(
    Array.from({ length: target }, (_, index) => ({
      templateId: 'common_chondrite',
      x: (index % 20) * 150,
      y: Math.floor(index / 20) * 150,
      remainingUnits: 1_000,
      isDepleted: false,
    })),
  )
}

describe('describeAsteroidBeltReport', () => {
  const report = {
    target: 200,
    before: 197,
    generated: 5,
    guaranteed: 0,
    stationsShort: 0,
    unplaced: 0,
  }

  it('names the asteroids of the guarantee and what found no room when there are any', () => {
    expect(describeAsteroidBeltReport(report)).toBe(
      'Asteroid belt: generated 5, non-depleted 202/200.',
    )
    expect(
      describeAsteroidBeltReport({ ...report, guaranteed: 2, stationsShort: 1, unplaced: 3 }),
    ).toBe(
      'Asteroid belt: generated 5, non-depleted 202/200. (2 for the station scan guarantee, 1 stations short of the guarantee, 3 found no room.)',
    )
  })
})

describe('asteroidBeltTopUpSeed', () => {
  it('builds the seed of a top-up from the belt seed and the instant', () => {
    expect(asteroidBeltTopUpSeed('belt', new Date(T0))).toBe(`belt:${String(T0)}`)
  })
})

describe.runIf(runDbTests)('topUpAsteroidBelt', () => {
  const services = { db, catalog: testGameCatalog }

  it('gives the same asteroids at the same instant on the same map, dated at that instant', async () => {
    await clearTestDatabase()
    await topUpAsteroidBelt(services, new Date(T0))
    const first = await snapshotGeneratedAsteroids()

    await clearTestDatabase()
    await topUpAsteroidBelt(services, new Date(T0))
    const again = await snapshotGeneratedAsteroids()

    await clearTestDatabase()
    await topUpAsteroidBelt(services, new Date(T0 + 1))
    const later = await snapshotGeneratedAsteroids()

    expect(first).toHaveLength(target)
    expect(again).toEqual(first)
    expect(first.every((row) => row.createdAt.getTime() === T0)).toBe(true)
    expect(later.map((row) => [row.x, row.y])).not.toEqual(first.map((row) => [row.x, row.y]))
  })

  it('changes nothing when run again at the same instant', async () => {
    await clearTestDatabase()
    await topUpAsteroidBelt(services, new Date(T0))
    await depleteAsteroids(4)
    const first = await db.transaction((tx) =>
      topUpAsteroidBeltInTransaction(tx, testGameCatalog, new Date(T0 + 1)),
    )
    const afterFirst = await snapshotGeneratedAsteroids()
    const second = await db.transaction((tx) =>
      topUpAsteroidBeltInTransaction(tx, testGameCatalog, new Date(T0 + 1)),
    )

    expect(first).toMatchObject({ before: target - 4, generated: 4 })
    expect(second).toMatchObject({ before: target, generated: 0 })
    expect(await snapshotGeneratedAsteroids()).toEqual(afterFirst)
  })
})

describe.runIf(runDbTests)('world.asteroid_belt.top_up.v1', () => {
  function servicesWith(catalog = testGameCatalog): AppServices {
    return createTestServices({ clock: createTestClock(TEST_CLOCK_START), catalog })
  }

  it('tops the belt up at its due time and moves the repeating row one interval later', async () => {
    await clearTestDatabase()
    const services = servicesWith()
    await topUpAsteroidBelt(services, new Date(T0 - 1))
    await ensureAsteroidBeltTopUpScheduled(services)
    await depleteAsteroids(3)
    const [event] = await db
      .update(domainEvents)
      .set({ dueAt: TEST_CLOCK_START, attempts: 2, lastError: 'earlier failure' })
      .where(eq(domainEvents.idempotencyKey, ASTEROID_BELT_TOP_UP_EVENT_TYPE))
      .returning({ id: domainEvents.id })

    expect(await processDueDomainEventById(services, event?.id ?? '')).toBe('processed')

    expect(await countNonDepleted()).toBe(target)
    const newRows = await db.select().from(asteroid).where(eq(asteroid.createdAt, TEST_CLOCK_START))
    expect(newRows).toHaveLength(3)
    expect(await selectBeltEvents()).toEqual([
      expect.objectContaining({
        id: event?.id,
        scopeType: 'world',
        payloadJson: { trigger: 'schedule' },
        dueAt: new Date(T0 + intervalMs),
        attempts: 0,
        lastError: null,
        nextAttemptAt: null,
        failedAt: null,
      }),
    ])
  })

  it('is idempotent: a second row at the same instant finds the belt full and creates nothing', async () => {
    await clearTestDatabase()
    const services = servicesWith()
    await topUpAsteroidBelt(services, new Date(T0 - 1))
    await depleteAsteroids(2)
    const depleted = await db
      .select({ id: asteroid.id })
      .from(asteroid)
      .where(eq(asteroid.isDepleted, true))
    await db.transaction(async (tx) => {
      for (const row of depleted) {
        await requestAsteroidBeltTopUp(tx, {
          trigger: 'depletion',
          asteroidId: row.id,
          at: TEST_CLOCK_START,
        })
      }
    })
    const events = await selectBeltEvents()
    expect(events).toHaveLength(2)

    expect(await processDueDomainEventById(services, events[0]?.id ?? '')).toBe('processed')
    const afterFirst = await snapshotGeneratedAsteroids()
    expect(await processDueDomainEventById(services, events[1]?.id ?? '')).toBe('processed')

    expect(await snapshotGeneratedAsteroids()).toEqual(afterFirst)
    expect(await countNonDepleted()).toBe(target)
    expect(await selectBeltEvents()).toEqual([])
  })

  it('creates the missing asteroids once when two workers run two rows of one instant at the same time', async () => {
    await clearTestDatabase()
    const services = servicesWith()
    await topUpAsteroidBelt(services, new Date(T0 - 1))
    await depleteAsteroids(2)
    const depleted = await db
      .select({ id: asteroid.id })
      .from(asteroid)
      .where(eq(asteroid.isDepleted, true))
    await db.transaction(async (tx) => {
      for (const row of depleted) {
        await requestAsteroidBeltTopUp(tx, {
          trigger: 'depletion',
          asteroidId: row.id,
          at: TEST_CLOCK_START,
        })
      }
    })
    const events = await selectBeltEvents()
    expect(events).toHaveLength(2)
    // Open a second idle connection first, so both workers start at once instead of the second
    // waiting for a new connection while the first finishes.
    const clients = await Promise.all([pool.connect(), pool.connect()])
    clients.forEach((client) => client.release())

    const results = await Promise.all(
      events.map((event) => processDueDomainEventById(services, event.id)),
    )

    expect(results).toEqual(['processed', 'processed'])
    expect(await countNonDepleted()).toBe(target)
    expect(
      await db.select().from(asteroid).where(eq(asteroid.createdAt, TEST_CLOCK_START)),
    ).toHaveLength(2)
    expect(await selectBeltEvents()).toEqual([])
  })

  it('asks for a top-up when a launch takes the last units of an asteroid, and only then', async () => {
    await clearTestDatabase()
    const services = servicesWith()
    const station = await seedMiningStation(0, 0)
    const large = await insertMiningAsteroid(300, 0, 100_000)
    await launchRig(services, station, large)
    expect(await selectBeltEvents()).toEqual([])

    await clearTestDatabase()
    const other = await seedMiningStation(0, 0)
    const small = await insertMiningAsteroid(300, 0, 10)
    await launchRig(services, other, small)

    const [event, ...rest] = await selectBeltEvents()
    expect(rest).toEqual([])
    expect(event).toMatchObject({
      scopeType: 'world',
      stationId: null,
      payloadJson: { trigger: 'depletion', asteroid_id: small },
      idempotencyKey: `${ASTEROID_BELT_TOP_UP_EVENT_TYPE}:depletion:${small}:${String(T0)}`,
      dueAt: TEST_CLOCK_START,
    })

    expect(await processDueDomainEventById(services, event?.id ?? '')).toBe('processed')
    expect(await countNonDepleted()).toBe(target)
    expect(await selectBeltEvents()).toEqual([])
  })

  describe('station scan guarantee', () => {
    const guaranteed = testCatalogWithStationScanGuarantee(2)
    const unguaranteed = testCatalogWithStationScanGuarantee(null)
    const rangeUnits = mapRules(guaranteed).asteroidSpawnRules.stationScanGuarantee?.rangeUnits ?? 0
    const farPoint = { x: 9_000, y: 9_000 }

    it('places the missing asteroids within the level 1 scan range of a station, even on a full belt', async () => {
      await clearTestDatabase()
      await fillCornerBelt()
      const station = await seedMiningStation(farPoint.x, farPoint.y)
      await db.transaction((tx) =>
        requestAsteroidBeltTopUp(tx, {
          trigger: 'station_created',
          stationId: station.stationId,
          at: TEST_CLOCK_START,
        }),
      )
      const [event] = await selectBeltEvents()

      const services = servicesWith(guaranteed)
      expect(await processDueDomainEventById(services, event?.id ?? '')).toBe('processed')
      expect(services.logger.info).toHaveBeenCalledWith(
        expect.objectContaining({ trigger: 'station_created', generated: 2, guaranteed: 2 }),
        'asteroid_belt_topped_up',
      )

      const placed = await db
        .select({ x: asteroid.x, y: asteroid.y })
        .from(asteroid)
        .where(eq(asteroid.createdAt, TEST_CLOCK_START))
      expect(placed).toHaveLength(2)
      expect(placed.every((row) => distanceUnits(row, farPoint) <= rangeUnits)).toBe(true)
      expect(await countNonDepleted()).toBe(target + 2)
      expect(await selectBeltEvents()).toEqual([])
    })

    it('gives a station more at its creation than a later top-up does', async () => {
      await clearTestDatabase()
      await fillCornerBelt()
      const station = await seedMiningStation(farPoint.x, farPoint.y)
      const services = servicesWith(testCatalogWithStationScanGuarantee(1, 5))
      const topUpFor = async (trigger: 'station_created' | 'station_returned') => {
        await db.transaction((tx) =>
          requestAsteroidBeltTopUp(tx, {
            trigger,
            stationId: station.stationId,
            at: TEST_CLOCK_START,
          }),
        )
        const [event] = await selectBeltEvents()
        expect(await processDueDomainEventById(services, event?.id ?? '')).toBe('processed')
      }

      await topUpFor('station_created')
      expect(await countNonDepleted()).toBe(target + 5)

      await db
        .update(asteroid)
        .set({ isDepleted: true, remainingUnits: 0 })
        .where(eq(asteroid.createdAt, TEST_CLOCK_START))
      await topUpFor('station_returned')
      expect(await countNonDepleted()).toBe(target + 1)
    })

    it('places nothing for the station while the guarantee is off', async () => {
      await clearTestDatabase()
      await fillCornerBelt()
      await seedMiningStation(farPoint.x, farPoint.y)

      const report = await topUpAsteroidBelt({ db, catalog: unguaranteed }, TEST_CLOCK_START)

      expect(report).toMatchObject({ before: target, generated: 0, guaranteed: 0 })
    })

    it('makes the creation of a station ask for a top-up, only while the guarantee is on', async () => {
      await clearTestDatabase()
      const [first] = await db.insert(players).values({ displayName: 'Off' }).returning()
      await createStationForPlayer(servicesWith(unguaranteed), first?.id ?? '')
      expect(await selectBeltEvents()).toEqual([])

      const [second] = await db.insert(players).values({ displayName: 'On' }).returning()
      const stationId = await createStationForPlayer(servicesWith(guaranteed), second?.id ?? '')

      expect(await selectBeltEvents()).toEqual([
        expect.objectContaining({
          scopeType: 'world',
          payloadJson: { trigger: 'station_created', station_id: stationId },
          dueAt: TEST_CLOCK_START,
        }),
      ])
    })
  })

  it('logs a top-up that found no room for every asteroid, and still moves its row', async () => {
    await clearTestDatabase()
    const map = testGameCatalog.config.map
    const crowded = {
      ...testGameCatalog,
      config: {
        ...testGameCatalog.config,
        map: { ...map, world_bounds: { min_x: 0, max_x: 600, min_y: 0, max_y: 600 } },
      },
    }
    const services = servicesWith(crowded)
    await ensureAsteroidBeltTopUpScheduled(services)
    const [event] = await db
      .update(domainEvents)
      .set({ dueAt: TEST_CLOCK_START })
      .where(eq(domainEvents.idempotencyKey, ASTEROID_BELT_TOP_UP_EVENT_TYPE))
      .returning({ id: domainEvents.id })

    expect(await processDueDomainEventById(services, event?.id ?? '')).toBe('processed')

    const placed = await countNonDepleted()
    expect(placed).toBeLessThan(target)
    expect(services.logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({
        trigger: 'schedule',
        generated: placed,
        unplaced: target - placed,
      }),
      'asteroid_belt_short',
    )
    expect(await selectBeltEvents()).toEqual([
      expect.objectContaining({ dueAt: new Date(T0 + intervalMs) }),
    ])
  })

  it('takes no station lock and no asteroid lock: it runs while a command holds a station and an asteroid', async () => {
    await clearTestDatabase()
    const services = servicesWith()
    const station = await seedMiningStation(0, 0)
    const held = await insertMiningAsteroid(300, 0, 1_000)
    await ensureAsteroidBeltTopUpScheduled(services)
    const [event] = await db
      .update(domainEvents)
      .set({ dueAt: TEST_CLOCK_START })
      .where(
        and(
          eq(domainEvents.idempotencyKey, ASTEROID_BELT_TOP_UP_EVENT_TYPE),
          eq(domainEvents.scopeType, 'world'),
        ),
      )
      .returning({ id: domainEvents.id })
    const holder = await pool.connect()
    try {
      await holder.query('begin')
      await holder.query('select id from stations where id = $1 for update', [station.stationId])
      await holder.query('select id from asteroid where id = $1 for update', [held])

      expect(await processDueDomainEventById(services, event?.id ?? '')).toBe('processed')
      expect(await countNonDepleted()).toBe(target)
    } finally {
      await holder.query('rollback')
      holder.release()
    }
  })
})
