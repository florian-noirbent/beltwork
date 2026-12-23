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
      max_new_bots_per_hour: 2,
      max_retired_per_hour: 2,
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
    metrics: () => deps.metrics,
    /** Forgets everything the process holds in memory. */
    restart: () => {
      deps = testBotsDeps({ services, config, random: seededRandom(99) })
    },
    runFor: async (minutes: number) => {
      for (let minute = 0; minute < minutes; minute += 1) {
        await reconcilePopulation(deps, MINUTE_MS)
        clock.advance(MINUTE_MS)
      }
    },
  }
}

async function countBots(status: 'active' | 'retired'): Promise<number> {
  return db.$count(botPlayers, eq(botPlayers.status, status))
}

describe.runIf(process.env.RUN_DB_TESTS === '1')('reconcilePopulation', () => {
  it('grows to the target at the hourly pace, which a restart does not reset', async () => {
    const { runFor, restart, metrics } = await world()

    await runFor(30)
    restart()
    await runFor(29)
    expect(await countBots('active')).toBe(2)

    restart()
    await runFor(240)
    expect(await countBots('active')).toBe(5)
    expect(metrics().activeBots.get({ profile: 'casual_miner' })).toBe(5)
    expect(metrics().populationTarget.get({ kind: 'target_bots' })).toBe(5)
    expect(metrics().populationTarget.get({ kind: 'real_daily_active' })).toBe(0)
    expect(metrics().created.get({ profile: 'casual_miner' })).toBe(3)
  })

  it('counts the real players of the last 24 hours, guests included and bots left out', async () => {
    const { runFor, ago, metrics } = await world()
    await insertRealPlayer(ago(MINUTE_MS))
    await insertRealPlayer(ago(DAY_MS - 10 * MINUTE_MS), 'local')
    await insertRealPlayer(ago(DAY_MS + MINUTE_MS))
    await insertRealPlayer(null)
    await insertBot({ createdAt: ago(DAY_MS), lastSeenAt: ago(MINUTE_MS) })
    await insertBot({ createdAt: ago(DAY_MS), lastSeenAt: ago(MINUTE_MS), status: 'retired' })

    await runFor(1)

    expect(metrics().populationTarget.get({ kind: 'real_daily_active' })).toBe(2)
    expect(metrics().populationTarget.get({ kind: 'target_bots' })).toBe(3)
  })

  it('retires bots at the hourly pace when real players join, but none in a session', async () => {
    const { runFor, restart, clock, ago, metrics } = await world()
    const busy = await insertBot({ createdAt: ago(DAY_MS), nextSessionAt: clock.now() })
    for (let index = 0; index < 4; index += 1) {
      await insertBot({ createdAt: ago(DAY_MS), nextSessionAt: clock.now() })
    }
    const [session] = await db
      .insert(botSessions)
      .values({ playerId: busy, startedAt: clock.now(), plannedEndAt: clock.now() })
      .returning()
    for (let index = 0; index < 5; index += 1) {
      await insertRealPlayer(clock.now())
    }

    await runFor(30)
    restart()
    await runFor(29)
    expect(await countBots('retired')).toBe(2)
    await runFor(180)
    expect(await countBots('retired')).toBe(4)
    expect(metrics().retired.get({ reason: 'real_players_joined' })).toBe(2)
    expect(await readBot(busy)).toMatchObject({ status: 'active' })

    await db.update(botSessions).set({ status: 'completed' }).where(eq(botSessions.id, session.id))
    await runFor(60)
    expect(await readBot(busy)).toMatchObject({
      status: 'retired',
      retiredReason: 'real_players_joined',
      nextSessionAt: null,
      nextSessionMinutes: null,
    })
  })

  it('replaces some old bots by new ones every day, and keeps their number', async () => {
    const { runFor, restart, ago } = await world({ daily_replacement_permille: 400 })
    const old: string[] = []
    for (let index = 0; index < 5; index += 1) {
      old.push(await insertBot({ createdAt: ago(3 * DAY_MS) }))
    }

    for (let day = 0; day < 2; day += 1) {
      await runFor(24 * 60)
      restart()
    }

    // Two of the five bots a day, give or take the random moments.
    const retired = await db.select().from(botPlayers).where(eq(botPlayers.status, 'retired'))
    expect(retired.length).toBeGreaterThanOrEqual(3)
    expect(retired.length).toBeLessThanOrEqual(6)
    for (const bot of retired) {
      expect(bot.retiredReason).toBe('daily_replacement')
      expect((bot.retiredAt?.getTime() ?? 0) - bot.createdAt.getTime()).toBeGreaterThan(DAY_MS)
    }
    expect(await countBots('active')).toBeGreaterThanOrEqual(4)
    const replaced = await Promise.all(old.map(readBot))
    expect(replaced.some((bot) => bot.status === 'active')).toBe(true)
  }, 60_000)

  it('gives a bot whose profile left the config another one', async () => {
    const { runFor, ago } = await world()
    const playerId = await insertBot({ createdAt: ago(DAY_MS), profileId: 'gone' })

    await runFor(1)

    expect((await readBot(playerId)).profileId).toBe('casual_miner')
  })
})
