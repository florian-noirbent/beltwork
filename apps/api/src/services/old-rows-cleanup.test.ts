import { and, eq, isNull } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { env } from '../config.js'
import { db, pool } from '../db/client.js'
import {
  asteroid,
  domainEvents,
  miningOperations,
  passwordResetTokens,
  playerJournalEntries,
  scannedAsteroids,
  sessions,
} from '../db/schema.js'
import { deleteDepletedAsteroids, deleteOldJournalEntries } from '../infra/old-rows.js'
import { createTestServices } from '../test/createTestServices.js'
import {
  insertMiningAsteroid,
  launchRig,
  recordScan,
  seedMiningStation,
  type TestMiningStation,
} from '../test/miningFixtures.js'
import { TEST_CLOCK_START } from '../test/testClock.js'
import { useIsolatedTestDatabase } from '../test/testDatabase.js'
import { processDueDomainEventById } from './domain-events.service.js'
import { getObjectivesForPlayer } from './objectives.service.js'
import {
  DEPLETED_ASTEROID_RETENTION_DAYS,
  ENDED_SESSION_RETENTION_DAYS,
  ensureOldRowsCleanupScheduled,
  OLD_ROWS_CLEANUP_EVENT_TYPE,
  OLD_ROWS_CLEANUP_INTERVAL_MS,
} from './old-rows-cleanup.service.js'

const runDbTests = process.env.RUN_DB_TESTS === '1'
const T0 = TEST_CLOCK_START.getTime()
const DAY_MS = 24 * 60 * 60 * 1000
const JOURNAL_CUTOFF = T0 - env.JOURNAL_RETENTION_DAYS * DAY_MS
const DEPLETED_CUTOFF = T0 - DEPLETED_ASTEROID_RETENTION_DAYS * DAY_MS

/** Runs the cleanup event as if it were due at `TEST_CLOCK_START`. */
async function runCleanup(services = createTestServices()): Promise<void> {
  await ensureOldRowsCleanupScheduled(services)
  const [event] = await db
    .update(domainEvents)
    .set({ dueAt: TEST_CLOCK_START })
    .where(eq(domainEvents.eventType, OLD_ROWS_CLEANUP_EVENT_TYPE))
    .returning({ id: domainEvents.id })
  expect(await processDueDomainEventById(services, event?.id ?? '')).toBe('processed')
}

async function insertJournalEntry(
  station: TestMiningStation,
  eventType: string,
  occurredAt: number,
  metadataJson: Record<string, unknown> = {},
): Promise<string> {
  const [row] = await db
    .insert(playerJournalEntries)
    .values({
      playerId: station.playerId,
      stationId: station.stationId,
      eventType,
      importance: 'info',
      description: 'Something happened.',
      occurredAt: new Date(occurredAt),
      metadataJson,
    })
    .returning({ id: playerJournalEntries.id })
  return row?.id ?? ''
}

async function journalIds(): Promise<string[]> {
  const rows = await db.select({ id: playerJournalEntries.id }).from(playerJournalEntries)
  return rows.map((row) => row.id).sort()
}

async function insertDepletedAsteroid(x: number, updatedAt: number): Promise<string> {
  const id = await insertMiningAsteroid(x, 0)
  await db
    .update(asteroid)
    .set({ remainingUnits: 0, isDepleted: true, updatedAt: new Date(updatedAt) })
    .where(eq(asteroid.id, id))
  return id
}

async function insertOperation(
  station: TestMiningStation,
  asteroidId: string,
  completedAt: number | null,
): Promise<string> {
  const [row] = await db
    .insert(miningOperations)
    .values({
      stationId: station.stationId,
      asteroidId,
      miningRateUnitsPerMin: 60,
      completedAt: completedAt === null ? null : new Date(completedAt),
    })
    .returning({ id: miningOperations.id })
  return row?.id ?? ''
}

async function asteroidIds(): Promise<string[]> {
  const rows = await db.select({ id: asteroid.id }).from(asteroid)
  return rows.map((row) => row.id).sort()
}

describe.runIf(runDbTests)('old rows cleanup', () => {
  useIsolatedTestDatabase()

  it('deletes the sessions that ended more than the retention before the due time', async () => {
    const { playerId } = await seedMiningStation(0, 0)
    const cutoff = T0 - ENDED_SESSION_RETENTION_DAYS * DAY_MS
    const seed = (sessionToken: string, expiresAt: number, revokedAt: number | null) => ({
      playerId,
      sessionToken,
      expiresAt: new Date(expiresAt),
      revokedAt: revokedAt === null ? null : new Date(revokedAt),
    })
    await db
      .insert(sessions)
      .values([
        seed('live', T0 + DAY_MS, null),
        seed('expired', cutoff - 1, null),
        seed('just expired', cutoff, null),
        seed('revoked', T0 + DAY_MS, cutoff - 1),
        seed('just revoked', T0 + DAY_MS, cutoff),
      ])

    await runCleanup()

    const rows = await db.select({ token: sessions.sessionToken }).from(sessions)
    expect(rows.map((row) => row.token).sort()).toEqual(['just expired', 'just revoked', 'live'])
  })

  it('deletes the password reset tokens that have expired', async () => {
    const { playerId } = await seedMiningStation(0, 0)
    const seed = (tokenHash: string, expiresAt: number) => ({
      playerId,
      tokenHash,
      createdAt: new Date(T0 - DAY_MS),
      expiresAt: new Date(expiresAt),
    })
    await db.insert(passwordResetTokens).values([seed('expired', T0 - 1), seed('live', T0 + 1)])

    await runCleanup()

    const rows = await db.select({ hash: passwordResetTokens.tokenHash }).from(passwordResetTokens)
    expect(rows).toEqual([{ hash: 'live' }])
  })

  it('deletes old journal entries but never the one that completes an objective or a contract step', async () => {
    const services = createTestServices()
    const ada = await seedMiningStation(0, 0)
    const bob = await seedMiningStation(500, 0)
    const old = (minutes: number) => JOURNAL_CUTOFF - DAY_MS + minutes * 60_000
    const upgraded = 'station.building.upgrade.finalize.v1'
    const arrived = 'station.mining.rig.arrived.v1'
    const sold = 'station.trade.trip.arrived.v1'

    const kept = [
      await insertJournalEntry(ada, arrived, old(1)),
      // Two entries of the same instant are both kept.
      await insertJournalEntry(ada, arrived, old(1)),
      await insertJournalEntry(ada, upgraded, old(3), { building_type: 'storage', level: 2 }),
      // An objective and a contract step.
      await insertJournalEntry(ada, upgraded, old(5), { building_type: 'storage', level: 3 }),
      // Only a contract step matches this one: other upgrades did the objectives before it.
      await insertJournalEntry(ada, upgraded, old(6), { building_type: 'life_support', level: 2 }),
      await insertJournalEntry(ada, sold, old(7), { released_credits: 50 }),
      await insertJournalEntry(bob, arrived, old(8)),
      await insertJournalEntry(ada, 'station.relocated.v1', JOURNAL_CUTOFF),
    ]
    await insertJournalEntry(ada, arrived, old(2))
    await insertJournalEntry(ada, upgraded, old(2), { building_type: 'storage', level: 'two' })
    await insertJournalEntry(ada, upgraded, old(4), { building_type: 'scanner', level: 2 })
    await insertJournalEntry(ada, sold, old(6), { released_credits: 0 })
    await insertJournalEntry(ada, 'station.relocated.v1', JOURNAL_CUTOFF - 1)
    const before = await getObjectivesForPlayer(services, ada.playerId)
    expect(before.objectives.filter((objective) => objective.completed_at !== null)).toHaveLength(4)
    expect(before.contract_steps.filter((step) => step.completed_at !== null)).toHaveLength(2)

    await runCleanup(services)
    expect(await journalIds()).toEqual([...kept].sort())
    expect(await getObjectivesForPlayer(services, ada.playerId)).toEqual(before)

    await runCleanup(services)
    expect(await journalIds()).toEqual([...kept].sort())
  })

  it('deletes at most the batch, the oldest entries first', async () => {
    const station = await seedMiningStation(0, 0)
    const ids: string[] = []
    for (let index = 0; index < 5; index += 1) {
      ids.push(await insertJournalEntry(station, 'station.relocated.v1', T0 + index))
    }
    const run = () =>
      db.transaction((tx) =>
        deleteOldJournalEntries(tx, { before: new Date(T0 + 4), keepFirstOf: [], limit: 3 }),
      )

    expect(await run()).toBe(3)
    expect(await journalIds()).toEqual(ids.slice(3).sort())
    expect(await run()).toBe(1)
    expect(await run()).toBe(0)
  })

  it('deletes old depleted asteroids with their finished operations and scans', async () => {
    const station = await seedMiningStation(0, 0)
    const old = await insertDepletedAsteroid(100, DEPLETED_CUTOFF - 1)
    await insertOperation(station, old, DEPLETED_CUTOFF)
    await recordScan(station.stationId, old)
    const recent = await insertDepletedAsteroid(200, DEPLETED_CUTOFF)
    const recentOperation = await insertOperation(station, recent, DEPLETED_CUTOFF)
    const mined = await insertDepletedAsteroid(300, DEPLETED_CUTOFF - 1)
    const finished = await insertOperation(station, mined, DEPLETED_CUTOFF - 1)
    const active = await insertOperation(station, mined, null)
    const live = await insertMiningAsteroid(400, 0)
    await db
      .update(asteroid)
      .set({ updatedAt: new Date(DEPLETED_CUTOFF - 1) })
      .where(eq(asteroid.id, live))

    await runCleanup()

    expect(await asteroidIds()).toEqual([recent, mined, live].sort())
    const operations = await db.select({ id: miningOperations.id }).from(miningOperations)
    expect(operations.map((row) => row.id).sort()).toEqual(
      [recentOperation, finished, active].sort(),
    )
    expect(await db.select().from(scannedAsteroids)).toEqual([])
  })

  it('leaves the rows another transaction holds for the next run, without waiting', async () => {
    const station = await seedMiningStation(0, 0)
    const held = await insertDepletedAsteroid(100, DEPLETED_CUTOFF - 1)
    const operationId = await insertOperation(station, held, DEPLETED_CUTOFF - 1)
    const free = await insertDepletedAsteroid(200, DEPLETED_CUTOFF - 1)
    await insertOperation(station, free, DEPLETED_CUTOFF - 1)
    const run = () =>
      db.transaction(async (tx) => {
        await tx.execute(`set local lock_timeout = '1s'`)
        return deleteDepletedAsteroids(tx, new Date(DEPLETED_CUTOFF), 10)
      })

    const client = await pool.connect()
    try {
      await client.query('begin')
      await client.query('delete from mining_operations where id = $1', [operationId])
      expect(await run()).toEqual({ asteroids: 1, miningOperations: 1 })
      expect(await asteroidIds()).toEqual([held])
      await client.query('rollback')
    } finally {
      client.release()
    }
    expect(await run()).toEqual({ asteroids: 1, miningOperations: 1 })
    expect(await asteroidIds()).toEqual([])
  })

  it('keeps an asteroid that a rig is out for, however old its depletion', async () => {
    const services = createTestServices()
    const station = await seedMiningStation(0, 0)
    const target = await insertMiningAsteroid(100, 0, 1)
    await launchRig(services, station, target)
    await db
      .update(asteroid)
      .set({ updatedAt: new Date(DEPLETED_CUTOFF - 1) })
      .where(eq(asteroid.id, target))

    await runCleanup(services)

    expect(await asteroidIds()).toEqual([target])
    const active = await db
      .select()
      .from(miningOperations)
      .where(and(eq(miningOperations.asteroidId, target), isNull(miningOperations.completedAt)))
    expect(active).toHaveLength(1)
  })

  it('has one event, which moves one interval after its due time', async () => {
    const services = createTestServices()
    expect(await ensureOldRowsCleanupScheduled(services)).toEqual({ cleanupEvent: 'created' })
    expect(await ensureOldRowsCleanupScheduled(services)).toEqual({ cleanupEvent: 'existing' })

    await runCleanup(services)

    const events = await db
      .select()
      .from(domainEvents)
      .where(eq(domainEvents.eventType, OLD_ROWS_CLEANUP_EVENT_TYPE))
    expect(events).toMatchObject([
      { dueAt: new Date(T0 + OLD_ROWS_CLEANUP_INTERVAL_MS), attempts: 0, failedAt: null },
    ])
  })
})
