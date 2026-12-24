import { eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { db } from '../db/client.js'
import { playerIdentities, players, sessions } from '../db/schema.js'
import { createTestServices } from '../test/createTestServices.js'
import { seedMiningStation } from '../test/miningFixtures.js'
import { clearTestDatabase } from '../test/testDatabase.js'
import {
  createSessionForPlayer,
  findActiveSessionIds,
  revokeSessionAndDeleteEphemeralGuestIfNeeded,
} from './session.service.js'

const runDbTests = process.env.RUN_DB_TESTS === '1'

/** Tells whether the player's row still exists. */
async function playerExists(playerId: string): Promise<boolean> {
  const rows = await db.select({ id: players.id }).from(players).where(eq(players.id, playerId))
  return rows.length > 0
}

describe.runIf(runDbTests)('revokeSessionAndDeleteEphemeralGuestIfNeeded', () => {
  it('deletes a guest without credentials', async () => {
    await clearTestDatabase()
    const services = createTestServices()
    const { playerId } = await seedMiningStation(0, 0)
    const sessionToken = await createSessionForPlayer(services, playerId)

    await revokeSessionAndDeleteEphemeralGuestIfNeeded(services, sessionToken)

    expect(await playerExists(playerId)).toBe(false)
  })

  it('keeps a guest with a linked identity, who can still sign in with it, and revokes the session', async () => {
    await clearTestDatabase()
    const services = createTestServices()
    const { playerId } = await seedMiningStation(0, 0)
    await db
      .insert(playerIdentities)
      .values({ playerId, provider: 'google', providerUserId: 'google-half-linked' })
    const sessionToken = await createSessionForPlayer(services, playerId)

    await revokeSessionAndDeleteEphemeralGuestIfNeeded(services, sessionToken)

    expect(await playerExists(playerId)).toBe(true)
    const [session] = await db
      .select({ revokedAt: sessions.revokedAt })
      .from(sessions)
      .where(eq(sessions.sessionToken, sessionToken))
    expect(session?.revokedAt).not.toBeNull()
  })

  it('keeps a player with an email and a password', async () => {
    await clearTestDatabase()
    const services = createTestServices()
    const { playerId } = await seedMiningStation(0, 0)
    await db
      .update(players)
      .set({ authType: 'local', email: 'kept@example.com', passwordHash: 'scrypt$x$y' })
      .where(eq(players.id, playerId))
    const sessionToken = await createSessionForPlayer(services, playerId)

    await revokeSessionAndDeleteEphemeralGuestIfNeeded(services, sessionToken)

    expect(await playerExists(playerId)).toBe(true)
  })
})

describe.runIf(runDbTests)('findActiveSessionIds', () => {
  it('leaves out the revoked, expired and unknown sessions', async () => {
    await clearTestDatabase()
    const services = createTestServices()
    const { playerId } = await seedMiningStation(0, 0)
    const now = services.clock.now()
    const later = new Date(now.getTime() + 1)
    const rows = await db
      .insert(sessions)
      .values([
        { playerId, sessionToken: 'active', expiresAt: later },
        { playerId, sessionToken: 'expired', expiresAt: now },
        { playerId, sessionToken: 'revoked', expiresAt: later, revokedAt: now },
        { playerId, sessionToken: 'not asked', expiresAt: later },
      ])
      .returning({ id: sessions.id })
    const [active, expired, revoked] = rows.map((row) => row.id)

    const found = await findActiveSessionIds(services, [
      active,
      expired,
      revoked,
      '00000000-0000-4000-8000-000000000000',
    ])

    expect([...found]).toEqual([active])
  })
})
