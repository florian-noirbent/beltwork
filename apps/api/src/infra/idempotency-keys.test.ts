import { IDEMPOTENCY_KEY_MAX_LENGTH } from '@beltwork/contracts'
import { eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { db, pool } from '../db/client.js'
import { domainEvents, MAX_IDEMPOTENCY_KEY_LENGTH, players } from '../db/schema.js'
import { processDueDomainEventById } from '../services/domain-events.service.js'
import {
  ensureIdempotencyKeysCleanupScheduled,
  IDEMPOTENCY_KEYS_CLEANUP_EVENT_TYPE,
  IDEMPOTENCY_KEYS_CLEANUP_INTERVAL_MS,
} from '../services/idempotency-keys-cleanup.service.js'
import { createTestServices } from '../test/createTestServices.js'
import { createTestClock, TEST_CLOCK_START } from '../test/testClock.js'
import { clearTestDatabase } from '../test/testDatabase.js'
import { DrizzleIdempotencyKeys } from './idempotency-keys.js'

const runDbTests = process.env.RUN_DB_TESTS === '1'
const HOUR_MS = 60 * 60 * 1000
const T0 = TEST_CLOCK_START.getTime()
const keys = new DrizzleIdempotencyKeys()

async function insertPlayer(): Promise<string> {
  const [player] = await db
    .insert(players)
    .values({ displayName: 'Pilot' })
    .returning({ id: players.id })
  if (!player) {
    throw new Error('no player inserted')
  }
  return player.id
}

/** Stores a key whose response is its name, created at `createdAt`. */
function saveKey(playerId: string, key: string, createdAt: number) {
  return db.transaction((tx) =>
    keys.save(tx, {
      playerId,
      key,
      route: 'POST /v1/mining/operations',
      requestHash: `hash-${key}`,
      response: { key },
      createdAt,
    }),
  )
}

async function storedKeyNames(): Promise<string[]> {
  const result = await pool.query<{ key: string }>('select key from idempotency_keys order by key')
  return result.rows.map((row) => row.key)
}

describe('MAX_IDEMPOTENCY_KEY_LENGTH', () => {
  it('equals IDEMPOTENCY_KEY_MAX_LENGTH of the contracts', () => {
    expect(MAX_IDEMPOTENCY_KEY_LENGTH).toBe(IDEMPOTENCY_KEY_MAX_LENGTH)
  })
})

describe.runIf(runDbTests)('DrizzleIdempotencyKeys', () => {
  it('finds a saved key with its request hash and its response, keys in their written order', async () => {
    await clearTestDatabase()
    const playerId = await insertPlayer()
    const response = { zeta: 1, alpha: { mid: true, a: [3, 1] } }

    await db.transaction((tx) =>
      keys.save(tx, {
        playerId,
        key: 'key-1',
        route: 'POST /v1/station/buildings',
        requestHash: 'hash-1',
        response,
        createdAt: T0,
      }),
    )
    const found = await db.transaction((tx) => keys.find(tx, playerId, 'key-1'))

    expect(found).toEqual({ requestHash: 'hash-1', response })
    expect(JSON.stringify(found?.response)).toBe(JSON.stringify(response))
    expect(await db.transaction((tx) => keys.find(tx, playerId, 'key-2'))).toBeNull()
  })

  it('refuses a second row for one player and key', async () => {
    await clearTestDatabase()
    const playerId = await insertPlayer()
    await saveKey(playerId, 'key-1', T0)

    await expect(saveKey(playerId, 'key-1', T0)).rejects.toThrow()
  })

  it('deletes the keys of every player created before the instant, and keeps the others', async () => {
    await clearTestDatabase()
    const first = await insertPlayer()
    const second = await insertPlayer()
    await saveKey(first, 'old-1', T0 - 2)
    await saveKey(second, 'old-2', T0 - 1)
    await saveKey(first, 'at-cutoff', T0)
    await saveKey(second, 'recent', T0 + 1)

    const deleted = await db.transaction((tx) => keys.deleteCreatedBefore(tx, T0))

    expect(deleted).toBe(2)
    expect(await storedKeyNames()).toEqual(['at-cutoff', 'recent'])
  })
})

describe.runIf(runDbTests)('world.idempotency_keys.cleanup.v1', () => {
  it('removes the keys older than the retention at its due time, only those, and moves one interval after its due time', async () => {
    await clearTestDatabase()
    // The worker runs the event ten minutes late: the cutoff and the next run follow `due_at`.
    const clock = createTestClock(new Date(T0 + 10 * 60_000))
    const services = createTestServices({ clock })
    const retentionMs = services.env.IDEMPOTENCY_KEY_RETENTION_HOURS * HOUR_MS
    const playerId = await insertPlayer()
    await saveKey(playerId, 'expired', T0 - retentionMs - 1)
    await saveKey(playerId, 'at-retention', T0 - retentionMs)
    await saveKey(playerId, 'recent', T0 - 1)
    // A key stored after the due time but before the worker ran is not judged by the clock.
    await saveKey(playerId, 'after-due', T0 + 5 * 60_000)

    await ensureIdempotencyKeysCleanupScheduled(services)
    const [event] = await db
      .update(domainEvents)
      .set({ dueAt: TEST_CLOCK_START, attempts: 2, lastError: 'earlier failure' })
      .where(eq(domainEvents.idempotencyKey, IDEMPOTENCY_KEYS_CLEANUP_EVENT_TYPE))
      .returning({ id: domainEvents.id })

    expect(await processDueDomainEventById(services, event?.id ?? '')).toBe('processed')

    expect(await storedKeyNames()).toEqual(['after-due', 'at-retention', 'recent'])
    const [rescheduled] = await db
      .select()
      .from(domainEvents)
      .where(eq(domainEvents.eventType, IDEMPOTENCY_KEYS_CLEANUP_EVENT_TYPE))
    expect(rescheduled).toMatchObject({
      id: event?.id,
      scopeType: 'world',
      dueAt: new Date(T0 + IDEMPOTENCY_KEYS_CLEANUP_INTERVAL_MS),
      processedAt: null,
      attempts: 0,
      lastError: null,
      nextAttemptAt: null,
      failedAt: null,
    })
  })
})
