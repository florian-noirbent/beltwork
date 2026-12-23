import type { BotSessionInput, BotSessionResult, Random01 } from '@beltwork/bots'
import type { BotProfileConfig, BotsConfig } from '@beltwork/game-config'
import { eq } from 'drizzle-orm'
import type { BotsDeps } from '../bots/play-session.js'
import { createAiBudget } from '../bots/ai-budget.js'
import { db } from '../db/client.js'
import { botPlayers, players, stations } from '../db/schema.js'
import { createBotMetrics } from '../observability/bot-metrics.js'
import { MetricsRegistry } from '../observability/metrics-registry.js'
import { createTestServices } from './createTestServices.js'
import { testGameCatalog } from './testGameConfig.js'

/** The repository's `bots.json`, as a copy that a test may change. */
export function testBotsConfig(population: Partial<BotsConfig['population']> = {}): BotsConfig {
  const config = structuredClone(testGameCatalog.config.bots) as BotsConfig
  return { ...config, population: { ...config.population, ...population } }
}

/** The first profile of the test config, with some values changed. */
export function testBotProfile(change: Partial<BotProfileConfig> = {}): BotProfileConfig {
  return { ...testBotsConfig().profiles[0], ...change }
}

/** A repeatable random source (mulberry32). */
export function seededRandom(seed: number): Random01 {
  let state = seed
  return () => {
    state = (state + 0x6d2b79f5) | 0
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state)
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 2 ** 32
  }
}

/** A session function that ends at once, with the state it was given. */
export function finishAtOnce(input: BotSessionInput): Promise<BotSessionResult> {
  return Promise.resolve({ state: input.state, end: 'completed' })
}

/** The parts of the bots process, on the test database, without a model. */
export function testBotsDeps(overrides: Partial<BotsDeps> = {}): BotsDeps {
  const services = overrides.services ?? createTestServices()
  const config = overrides.config ?? testBotsConfig()
  return {
    services,
    app: { inject: () => Promise.reject(new Error('no server')) } as unknown as BotsDeps['app'],
    config,
    metrics: createBotMetrics(new MetricsRegistry()),
    model: null,
    takeAiCall: createAiBudget(services, config.ai.max_calls_per_day),
    runSession: finishAtOnce,
    random: seededRandom(1),
    ...overrides,
  }
}

/** Inserts a real player, a guest by default. */
export async function insertRealPlayer(
  lastSeenAt: Date | null,
  authType: 'guest' | 'local' = 'guest',
): Promise<string> {
  const [player] = await db
    .insert(players)
    .values({ displayName: 'Real', authType, lastSeenAt })
    .returning({ id: players.id })
  return player.id
}

let stationCount = 0

/** Inserts a bot with an empty station, without the work of `createBot`. */
export async function insertBot(
  values: Partial<typeof botPlayers.$inferInsert> & { createdAt: Date; lastSeenAt?: Date },
): Promise<string> {
  const { lastSeenAt, ...bot } = values
  const [player] = await db
    .insert(players)
    .values({ displayName: 'Bot', authType: 'local', lastSeenAt })
    .returning({ id: players.id })
  stationCount += 1
  await db.insert(stations).values({ playerId: player.id, x: stationCount, y: 0 })
  await db
    .insert(botPlayers)
    .values({ profileId: 'casual_miner', chats: false, ...bot, playerId: player.id })
  return player.id
}

/** Reads the row of a bot. */
export async function readBot(playerId: string) {
  const [bot] = await db.select().from(botPlayers).where(eq(botPlayers.playerId, playerId))
  return bot
}
