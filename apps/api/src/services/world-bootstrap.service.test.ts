import { asc, eq, sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { db, pool } from '../db/client.js'
import { accounts, asteroid, domainEvents } from '../db/schema.js'
import { mapRules } from '../map/config.js'
import { isFarEnoughFromPoints } from '@beltwork/domain'
import { testGameCatalog } from '../test/testGameConfig.js'
import { clearTestDatabase } from '../test/testDatabase.js'
import { IDEMPOTENCY_KEYS_CLEANUP_EVENT_TYPE } from './idempotency-keys-cleanup.service.js'
import { bootstrapWorld, describeWorldBootstrapReport } from './world-bootstrap.service.js'

const runDbTests = process.env.RUN_DB_TESTS === '1'
const services = { db, catalog: testGameCatalog }
const mapConfig = mapRules(testGameCatalog)
const target = mapConfig.asteroidSpawnRules.targetNonDepletedAsteroids

/** Every asteroid row, in a stable order, to compare two states of the world. */
function snapshotAsteroids() {
  return db.select().from(asteroid).orderBy(asc(asteroid.id))
}

/** Every account row, in a stable order. */
function snapshotAccounts() {
  return db.select().from(accounts).orderBy(asc(accounts.id))
}

/** The rows of the idempotency key cleanup event, with their scope. */
function snapshotCleanupEvents() {
  return db
    .select({
      scopeType: domainEvents.scopeType,
      stationId: domainEvents.stationId,
      eventType: domainEvents.eventType,
      idempotencyKey: domainEvents.idempotencyKey,
      dueAt: domainEvents.dueAt,
    })
    .from(domainEvents)
    .where(eq(domainEvents.eventType, IDEMPOTENCY_KEYS_CLEANUP_EVENT_TYPE))
}

/** A migrated database with no row at all: `clearTestDatabase` creates the treasury too. */
async function clearToEmptyDatabase() {
  await clearTestDatabase()
  await pool.query('truncate table ledger_entries, accounts')
}

async function countNonDepleted(): Promise<number> {
  const [row] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(asteroid)
    .where(eq(asteroid.isDepleted, false))
  return row?.count ?? 0
}

describe.runIf(runDbTests)('bootstrapWorld', () => {
  it('fills an empty belt to its target, with the map spacing between asteroids and from hubs, creates the treasury and schedules the key cleanup', async () => {
    await clearToEmptyDatabase()

    const report = await bootstrapWorld(services)

    expect(report.asteroidBelt).toEqual({ target, before: 0, generated: target })
    expect(report.systemAccounts).toEqual({ treasury: 'created' })
    expect(report.idempotencyKeys).toEqual({ cleanupEvent: 'created' })
    expect(describeWorldBootstrapReport(report)).toEqual([
      `Asteroid belt: generated ${target}, non-depleted ${target}/${target}.`,
      'System accounts: created the treasury.',
      'Idempotency keys: scheduled the cleanup event.',
    ])
    expect(await snapshotCleanupEvents()).toEqual([
      expect.objectContaining({
        scopeType: 'world',
        stationId: null,
        idempotencyKey: IDEMPOTENCY_KEYS_CLEANUP_EVENT_TYPE,
      }),
    ])
    expect(await snapshotAccounts()).toEqual([
      expect.objectContaining({ kind: 'treasury', playerId: null, balance: 0 }),
    ])
    const rows = await snapshotAsteroids()
    expect(rows).toHaveLength(target)
    const separation = mapConfig.spawnConstraints.minAsteroidSeparation
    rows.forEach((row, index) => {
      const others = rows.filter((_, otherIndex) => otherIndex !== index)
      expect(isFarEnoughFromPoints(row.x, row.y, others, separation)).toBe(true)
      expect(
        isFarEnoughFromPoints(
          row.x,
          row.y,
          mapConfig.hubPoints,
          mapConfig.spawnConstraints.minHubDistance,
        ),
      ).toBe(true)
    })
  })

  it('leaves the same world when run twice as when run once', async () => {
    await clearToEmptyDatabase()

    await bootstrapWorld(services)
    const snapshotWorld = async () => ({
      asteroids: await snapshotAsteroids(),
      accounts: await snapshotAccounts(),
      cleanupEvents: await snapshotCleanupEvents(),
    })
    const afterOnce = await snapshotWorld()
    const second = await bootstrapWorld(services)
    const afterTwice = await snapshotWorld()

    expect(second.asteroidBelt).toEqual({ target, before: target, generated: 0 })
    expect(second.systemAccounts).toEqual({ treasury: 'existing' })
    expect(second.idempotencyKeys).toEqual({ cleanupEvent: 'existing' })
    expect(describeWorldBootstrapReport(second)).toEqual([
      `Asteroid belt: nothing to generate, non-depleted ${target}/${target}.`,
      'System accounts: nothing to create, the treasury exists.',
      'Idempotency keys: nothing to schedule, the cleanup event exists.',
    ])
    expect(afterTwice).toEqual(afterOnce)
  })

  it('generates only the asteroids missing from the target, keeping the others', async () => {
    await clearTestDatabase()
    await bootstrapWorld(services)
    const depleted = 3
    await db.execute(
      sql`update asteroid set is_depleted = true where id in (select id from asteroid order by id limit ${depleted})`,
    )
    const before = await snapshotAsteroids()

    const report = await bootstrapWorld(services)

    expect(report.asteroidBelt).toEqual({ target, before: target - depleted, generated: depleted })
    const after = await snapshotAsteroids()
    expect(after).toHaveLength(target + depleted)
    expect(after).toEqual(expect.arrayContaining(before))
    expect(await countNonDepleted()).toBe(target)
  })

  it('does not overfill the belt nor create two treasuries or cleanup events when two runs overlap', async () => {
    await clearToEmptyDatabase()
    // Open a second idle connection first, so both runs start at once instead of the second
    // waiting for a new connection while the first finishes.
    const clients = await Promise.all([pool.connect(), pool.connect()])
    clients.forEach((client) => client.release())

    const reports = await Promise.all([bootstrapWorld(services), bootstrapWorld(services)])

    expect(reports.map((report) => report.asteroidBelt.generated).sort((a, b) => a - b)).toEqual([
      0,
      target,
    ])
    expect(await countNonDepleted()).toBe(target)
    expect(reports.map((report) => report.systemAccounts.treasury).sort()).toEqual([
      'created',
      'existing',
    ])
    expect(await snapshotAccounts()).toHaveLength(1)
    expect(reports.map((report) => report.idempotencyKeys.cleanupEvent).sort()).toEqual([
      'created',
      'existing',
    ])
    expect(await snapshotCleanupEvents()).toHaveLength(1)
  })
})
