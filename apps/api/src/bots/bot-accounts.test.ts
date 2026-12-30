import { apiRoutes } from '@beltwork/contracts'
import { eq } from 'drizzle-orm'
import { describe, expect, it, vi } from 'vitest'
import { db } from '../db/client.js'
import { accounts, botPlayers, players, sessions, stations } from '../db/schema.js'
import {
  insertRealPlayer,
  readBot,
  seededRandom,
  testBotProfile,
  testBotsConfig,
  testBotsDeps,
} from '../test/botFixtures.js'
import { insertIssuingHubs } from '../test/contractFixtures.js'
import { createTestClock } from '../test/testClock.js'
import { clearTestDatabase } from '../test/testDatabase.js'
import { buildTestServerWithServices } from '../test/testServer.js'
import { createBot, signInBot } from './bot-accounts.js'
import { retireBot } from './bot-store.js'
import { botRemoteAddress, createInjectedGameApi } from './game-api.js'
import { reconcilePopulation } from './population-loop.js'

const DAY_MS = 86_400_000

const inAnHour = (from: Date) => new Date(from.getTime() + 3_600_000)

async function world() {
  await clearTestDatabase()
  const clock = createTestClock()
  const { app, services } = buildTestServerWithServices({ clock })
  return { app, services, clock }
}

describe.runIf(process.env.RUN_DB_TESTS === '1')('bot accounts', () => {
  it('creates a registered player with a station and a wallet, whose first session is due at once', async () => {
    const { services, clock } = await world()

    const created = await createBot(services, testBotsConfig(), seededRandom(4))

    const [player] = await db.select().from(players).where(eq(players.id, created.playerId))
    expect(player).toMatchObject({
      displayName: created.displayName,
      authType: 'local',
      email: null,
      passwordHash: null,
    })
    expect(player?.portrait).toBeGreaterThanOrEqual(1)
    expect(player?.portrait).toBeLessThanOrEqual(16)
    expect(await readBot(created.playerId)).toMatchObject({
      profileId: created.profileId,
      status: 'active',
      memory: '',
      strategy: null,
      nextSessionAt: clock.now(),
      createdAt: clock.now(),
    })
    expect(await db.select().from(stations)).toHaveLength(1)
    const wallets = await db.select().from(accounts).where(eq(accounts.playerId, created.playerId))
    expect(wallets.map((account) => account.kind).sort()).toEqual(['transit', 'wallet'])
  })

  it('gives the configured share of default names, and never a name that is taken in any case', async () => {
    const { services } = await world()
    const named = async (permille: number, seed: number) => {
      const config = testBotsConfig({ default_name_permille: permille })
      return (await createBot(services, config, seededRandom(seed))).displayName
    }

    expect(await named(1000, 1)).toMatch(/^[A-Z][a-z]+ [A-Z][a-z]+ \d{4}$/)
    const first = await named(0, 9)
    await db.update(players).set({ displayName: first.toUpperCase() })
    // The same random numbers draw the same name first, which is now taken.
    const second = await named(0, 9)
    expect(second.toLowerCase()).not.toBe(first.toLowerCase())
  })

  it('completes a bot whose creation a crash cut short, and leaves no trace of a failed insert', async () => {
    const { services } = await world()
    const failure = vi
      .spyOn(services.stationRepository, 'load')
      .mockRejectedValueOnce(new Error('crash'))
    await expect(createBot(services, testBotsConfig(), seededRandom(4))).rejects.toThrow('crash')
    failure.mockRestore()
    expect(await db.select().from(botPlayers)).toHaveLength(1)
    expect(await db.select().from(stations)).toHaveLength(0)

    // One bot is needed, and it exists: the run only completes it.
    const config = {
      ...testBotsConfig({ min_daily_active_players: 1 }),
      profiles: [testBotProfile({ rest_days_per_week: 0 })],
    }
    await reconcilePopulation(testBotsDeps({ services, config }), new AbortController().signal)

    expect(await db.select().from(stations)).toHaveLength(1)
  })

  it('signs a bot in with one lasting session, until the bot is retired', async () => {
    const { app, services, clock } = await world()
    const { playerId, displayName } = await createBot(services, testBotsConfig(), seededRandom(4))
    const cookie = await signInBot(services, playerId, inAnHour(clock.now()))
    const api = createInjectedGameApi({ app, cookie, remoteAddress: botRemoteAddress(playerId) })

    const reply = await api.request(apiRoutes.auth.sessionBootstrap, {})
    expect(reply.body).toMatchObject({
      authenticated: true,
      profile: { id: playerId, display_name: displayName },
    })
    expect((await api.request(apiRoutes.station.getStation, {})).status).toBe(200)

    clock.advance(DAY_MS)
    expect(await signInBot(services, playerId, inAnHour(clock.now()))).toBe(cookie)
    clock.advance(29 * DAY_MS)
    expect(await signInBot(services, playerId, inAnHour(clock.now()))).not.toBe(cookie)

    expect(await retireBot(db, playerId, 'daily_replacement', clock.now())).toBe(true)
    const rows = await db.select().from(sessions)
    expect(rows).toHaveLength(2)
    expect(rows.every((row) => row.revokedAt !== null)).toBe(true)
    expect((await api.request(apiRoutes.station.getStation, {})).status).toBe(401)
  })

  it('lets nobody sign in as a bot, and shows other players nothing that tells it apart', async () => {
    const { app, services, clock } = await world()
    await insertIssuingHubs()
    const bot = await createBot(services, testBotsConfig(), seededRandom(4))
    for (const email of ['', 'null', `${bot.playerId}@example.com`]) {
      const login = await app.inject({
        method: 'POST',
        url: '/v1/auth/login',
        payload: { email, password: 'null' },
      })
      expect([400, 401]).toContain(login.statusCode)
    }

    const viewerId = await insertRealPlayer(null)
    const cookie = await signInBot(services, viewerId, inAnHour(clock.now()))
    const read = async (url: string) => (await app.inject({ url, headers: { cookie } })).body
    const [map, board] = [await read('/v1/map'), await read('/v1/leaderboard')]
    expect(map).toContain(bot.displayName)
    expect(board).toContain(bot.displayName)
    for (const body of [map, board]) {
      expect(body).not.toMatch(/auth_type|profile|"bot|bot_/)
      expect(body).not.toContain(bot.profileId)
    }
  })
})
