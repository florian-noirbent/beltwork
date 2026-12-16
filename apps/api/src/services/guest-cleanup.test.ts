import { eq, inArray } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { db } from '../db/client.js'
import { domainEvents, playerIdentities, players, sessions, stations } from '../db/schema.js'
import { createTestServices } from '../test/createTestServices.js'
import { seedMiningStation } from '../test/miningFixtures.js'
import { createTestClock, TEST_CLOCK_START } from '../test/testClock.js'
import { clearTestDatabase } from '../test/testDatabase.js'
import { processDueDomainEventById } from './domain-events.service.js'
import {
  ABANDONED_GUEST_MIN_AGE_MS,
  deleteAbandonedGuests,
  ensureGuestCleanupScheduled,
  findAbandonedGuestIds,
  GUEST_CLEANUP_EVENT_TYPE,
  GUEST_CLEANUP_INTERVAL_MS,
} from './guest-cleanup.service.js'

const runDbTests = process.env.RUN_DB_TESTS === '1'
const T0 = TEST_CLOCK_START.getTime()
const DAY_MS = 24 * 60 * 60 * 1000
/** Old enough for the cleanup at `T0`. */
const OLD = new Date(T0 - ABANDONED_GUEST_MIN_AGE_MS - DAY_MS)

/** The kinds of session a test player can hold, judged at `T0`. */
type SessionState = 'live' | 'expired' | 'revoked'

/**
 * Seeds a player with a station, created at `createdAt`, with one session of each given state.
 *
 * @returns The player's id.
 */
async function seedPlayer(options: {
  createdAt?: Date
  sessionStates?: SessionState[]
  credentials?: boolean
  googleIdentity?: boolean
}): Promise<string> {
  const { playerId } = await seedMiningStation(0, 0)
  await db
    .update(players)
    .set({
      createdAt: options.createdAt ?? OLD,
      ...(options.credentials === true
        ? { authType: 'local', email: `${playerId}@example.com`, passwordHash: 'scrypt$x$y' }
        : {}),
    })
    .where(eq(players.id, playerId))
  for (const [index, state] of (options.sessionStates ?? []).entries()) {
    await db.insert(sessions).values({
      playerId,
      sessionToken: `${playerId}-${index}`,
      createdAt: new Date(T0 - 30 * DAY_MS),
      expiresAt: new Date(state === 'expired' ? T0 - 1 : T0 + DAY_MS),
      revokedAt: state === 'revoked' ? new Date(T0 - DAY_MS) : null,
    })
  }
  if (options.googleIdentity === true) {
    await db
      .insert(playerIdentities)
      .values({ playerId, provider: 'google', providerUserId: `google-${playerId}` })
  }
  return playerId
}

async function remainingPlayerIds(ids: string[]): Promise<string[]> {
  const rows = await db.select({ id: players.id }).from(players).where(inArray(players.id, ids))
  return rows.map((row) => row.id).sort()
}

describe.runIf(runDbTests)('abandoned guests', () => {
  it('finds only guests without credentials, identity or live session, old enough', async () => {
    await clearTestDatabase()
    const expired = await seedPlayer({ sessionStates: ['expired'] })
    const revoked = await seedPlayer({ sessionStates: ['revoked', 'expired'] })
    const neverSignedIn = await seedPlayer({ sessionStates: [] })
    const live = await seedPlayer({ sessionStates: ['expired', 'live'] })
    const withCredentials = await seedPlayer({ sessionStates: ['expired'], credentials: true })
    const withGoogle = await seedPlayer({ sessionStates: ['expired'], googleIdentity: true })
    const young = await seedPlayer({
      createdAt: new Date(T0 - ABANDONED_GUEST_MIN_AGE_MS + 1),
      sessionStates: [],
    })

    const found = await findAbandonedGuestIds({ db }, TEST_CLOCK_START, 100)

    expect([...found].sort()).toEqual([expired, revoked, neverSignedIn].sort())
    for (const kept of [live, withCredentials, withGoogle, young]) {
      expect(found).not.toContain(kept)
    }
  })

  it('deletes the abandoned guests with their stations and keeps every other player', async () => {
    await clearTestDatabase()
    const services = createTestServices()
    const abandoned = await seedPlayer({ sessionStates: ['expired'] })
    const live = await seedPlayer({ sessionStates: ['live'] })

    expect(await deleteAbandonedGuests(services, TEST_CLOCK_START)).toBe(1)

    expect(await remainingPlayerIds([abandoned, live])).toEqual([live])
    expect(
      await db.select({ id: stations.id }).from(stations).where(eq(stations.playerId, abandoned)),
    ).toEqual([])
    // A second run finds nothing more.
    expect(await deleteAbandonedGuests(services, TEST_CLOCK_START)).toBe(0)
  })

  it('runs as world.guests.cleanup.v1 at its due time and moves one interval later', async () => {
    await clearTestDatabase()
    // The worker runs the event ten minutes late: the condition and the next run follow `due_at`.
    const services = createTestServices({ clock: createTestClock(new Date(T0 + 10 * 60_000)) })
    const abandoned = await seedPlayer({ sessionStates: ['expired'] })
    // Its session expires after the due time but before the worker runs: judged at `due_at`, it
    // is still live, so the guest is kept.
    const expiringLate = await seedPlayer({})
    await db.insert(sessions).values({
      playerId: expiringLate,
      sessionToken: `${expiringLate}-late`,
      expiresAt: new Date(T0 + 5 * 60_000),
    })

    expect(await ensureGuestCleanupScheduled(services)).toEqual({ cleanupEvent: 'created' })
    expect(await ensureGuestCleanupScheduled(services)).toEqual({ cleanupEvent: 'existing' })
    const [event] = await db
      .update(domainEvents)
      .set({ dueAt: TEST_CLOCK_START, attempts: 1, lastError: 'earlier failure' })
      .where(eq(domainEvents.idempotencyKey, GUEST_CLEANUP_EVENT_TYPE))
      .returning({ id: domainEvents.id })

    expect(await processDueDomainEventById(services, event?.id ?? '')).toBe('processed')

    expect(await remainingPlayerIds([abandoned, expiringLate])).toEqual([expiringLate])
    const [rescheduled] = await db
      .select()
      .from(domainEvents)
      .where(eq(domainEvents.eventType, GUEST_CLEANUP_EVENT_TYPE))
    expect(rescheduled).toMatchObject({
      id: event?.id,
      scopeType: 'world',
      stationId: null,
      dueAt: new Date(T0 + GUEST_CLEANUP_INTERVAL_MS),
      processedAt: null,
      attempts: 0,
      lastError: null,
    })
  })
})
