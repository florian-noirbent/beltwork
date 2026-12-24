import { eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { db } from '../db/client.js'
import { botPlayers, botSessions } from '../db/schema.js'
import { createTestServices } from '../test/createTestServices.js'
import {
  insertBot,
  insertRealPlayer,
  readBot,
  seededRandom,
  testBotProfile,
  testBotsConfig,
  testBotsDeps,
} from '../test/botFixtures.js'
import { createTestClock } from '../test/testClock.js'
import { clearTestDatabase } from '../test/testDatabase.js'
import { reconcilePopulation } from './population-loop.js'

const MINUTE_MS = 60_000
const DAY_MS = 24 * 60 * MINUTE_MS

/** A world of a few bots that never skip a day, and its population loop. */
async function world(population: Parameters<typeof testBotsConfig>[0] = {}) {
  await clearTestDatabase()
  const clock = createTestClock()
  const services = createTestServices({ clock })
  const config = {
    ...testBotsConfig({
      min_daily_active_players: 5,
      surplus_tolerance: 0,
      daily_replacement_permille: 0,
      ...population,
    }),
    profiles: [testBotProfile({ skip_day_permille: 0 })],
  }
  let deps = testBotsDeps({ services, config })
  return {
    clock,
    config,
    ago: (ms: number) => new Date(clock.now().getTime() - ms),
    deps: () => deps,
    metrics: () => deps.metrics,
    /** Forgets everything the process holds in memory. */
    restart: () => {
      deps = testBotsDeps({ services, config, random: seededRandom(99) })
    },
    /** Runs the loop once a day, as the bots process does. */
    runDays: async (days: number) => {
      for (let day = 0; day < days; day += 1) {
        await reconcilePopulation(deps, new AbortController().signal)
        clock.advance(DAY_MS)
      }
    },
  }
}

async function countBots(status: 'active' | 'retired'): Promise<number> {
  return db.$count(botPlayers, eq(botPlayers.status, status))
}

describe.runIf(process.env.RUN_DB_TESTS === '1')('reconcilePopulation', () => {
  it('creates the missing bots in one run, and no more after a restart', async () => {
    const { runDays, restart, metrics } = await world()

    await runDays(1)
    restart()
    await runDays(1)

    expect(await countBots('active')).toBe(5)
    expect(metrics().activeBots.get({ profile: 'casual_miner' })).toBe(5)
    expect(metrics().populationTarget.get({ kind: 'target_bots' })).toBe(5)
    expect(metrics().populationTarget.get({ kind: 'real_daily_active' })).toBe(0)
    expect(metrics().created.get({ profile: 'casual_miner' })).toBeUndefined()
  })

  it('counts the real players of the last 24 hours, guests included and bots left out', async () => {
    const { runDays, ago, metrics } = await world()
    await insertRealPlayer(ago(MINUTE_MS))
    await insertRealPlayer(ago(DAY_MS - 10 * MINUTE_MS), 'local')
    await insertRealPlayer(ago(DAY_MS + MINUTE_MS))
    await insertRealPlayer(null)
    await insertBot({ createdAt: ago(DAY_MS), lastSeenAt: ago(MINUTE_MS) })
    await insertBot({ createdAt: ago(DAY_MS), lastSeenAt: ago(MINUTE_MS), status: 'retired' })

    await runDays(1)

    expect(metrics().populationTarget.get({ kind: 'real_daily_active' })).toBe(2)
    expect(metrics().populationTarget.get({ kind: 'target_bots' })).toBe(3)
  })

  it('retires the surplus bots when real players join, but none in a session', async () => {
    const { runDays, clock, ago, metrics } = await world()
    const busy = await insertBot({ createdAt: ago(DAY_MS), nextSessionAt: clock.now() })
    for (let index = 0; index < 4; index += 1) {
      await insertBot({ createdAt: ago(DAY_MS), nextSessionAt: clock.now() })
    }
    const [session] = await db
      .insert(botSessions)
      .values({ playerId: busy, startedAt: clock.now(), plannedEndAt: clock.now() })
      .returning()
    const joinToday = async () => {
      for (let index = 0; index < 5; index += 1) {
        await insertRealPlayer(clock.now())
      }
    }

    await joinToday()
    await runDays(1)
    expect(await countBots('retired')).toBe(4)
    expect(metrics().retired.get({ reason: 'real_players_joined' })).toBe(4)
    expect(await readBot(busy)).toMatchObject({ status: 'active' })

    await db.update(botSessions).set({ status: 'completed' }).where(eq(botSessions.id, session.id))
    await joinToday()
    await runDays(1)
    expect(await readBot(busy)).toMatchObject({
      status: 'retired',
      retiredReason: 'real_players_joined',
      nextSessionAt: null,
      nextSessionMinutes: null,
    })
  })

  it('replaces some old bots by new ones in a run, and keeps their number', async () => {
    const { runDays, ago } = await world({ daily_replacement_permille: 400 })
    const old: string[] = []
    for (let index = 0; index < 5; index += 1) {
      old.push(await insertBot({ createdAt: ago(3 * DAY_MS) }))
    }

    await runDays(1)

    // Two of the five bots.
    const retired = await db.select().from(botPlayers).where(eq(botPlayers.status, 'retired'))
    expect(retired).toHaveLength(2)
    for (const bot of retired) {
      expect(bot.retiredReason).toBe('daily_replacement')
      expect(old).toContain(bot.playerId)
    }
    expect(await countBots('active')).toBe(5)
  })

  it('creates no further bot once it is stopped', async () => {
    const { deps } = await world()
    const stop = new AbortController()
    stop.abort()

    await reconcilePopulation(deps(), stop.signal)

    expect(await countBots('active')).toBe(0)
  })

  it('replaces no bot of less than a day', async () => {
    const { runDays, ago } = await world({ daily_replacement_permille: 400 })
    await insertBot({ createdAt: ago(3 * DAY_MS) })
    for (let index = 0; index < 4; index += 1) {
      await insertBot({ createdAt: ago(DAY_MS / 2) })
    }

    await runDays(1)

    expect(await countBots('retired')).toBe(1)
    expect(await countBots('active')).toBe(5)
  })

  it('gives a bot whose profile left the config another one', async () => {
    const { runDays, ago } = await world()
    const playerId = await insertBot({ createdAt: ago(DAY_MS), profileId: 'gone' })

    await runDays(1)

    expect((await readBot(playerId)).profileId).toBe('casual_miner')
  })
})
