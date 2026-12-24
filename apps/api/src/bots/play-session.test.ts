import type { BotSessionInput, BotSessionResult } from '@beltwork/bots'
import { apiRoutes } from '@beltwork/contracts'
import { describe, expect, it } from 'vitest'
import { db } from '../db/client.js'
import { idempotencyKeys, playerConnectionDays, players } from '../db/schema.js'
import { seededRandom, testBotsConfig, testBotsDeps } from '../test/botFixtures.js'
import { insertIssuingHubs } from '../test/contractFixtures.js'
import { createTestClock } from '../test/testClock.js'
import { clearTestDatabase } from '../test/testDatabase.js'
import { repositoryGameConfig } from '../test/testGameConfig.js'
import { buildTestServerWithServices } from '../test/testServer.js'
import { countRealActivePlayers } from './bot-store.js'
import { createBot } from './bot-accounts.js'
import { BotOrchestrator } from './orchestrator.js'

describe.runIf(process.env.RUN_DB_TESTS === '1')('a session through the real API', () => {
  it('plays with the rules of every player, and is seen like one', async () => {
    await clearTestDatabase()
    await insertIssuingHubs()
    const clock = createTestClock()
    const { app, services } = buildTestServerWithServices({ ...repositoryGameConfig, clock })
    // No bot is wanted, so the first step, which runs the population loop, creates none.
    const config = testBotsConfig({ min_daily_active_players: 0 })
    const statuses: number[] = []
    const runSession = async ({ api, state }: BotSessionInput): Promise<BotSessionResult> => {
      const build = {
        body: { building_type: 'life_support', slot_index: 9 },
      }
      statuses.push(
        (await api.request(apiRoutes.map.getMap, { query: { bbox: undefined } })).status,
        (await api.request(apiRoutes.station.createBuilding, build)).status,
        (await api.request(apiRoutes.station.createBuilding, build)).status,
      )
      return { state, end: 'completed' }
    }
    const deps = testBotsDeps({ app, services, config, runSession })
    const orchestrator = new BotOrchestrator(deps, new AbortController().signal)
    await orchestrator.step()
    const { playerId } = await createBot(services, config, seededRandom(2))

    await orchestrator.step()
    await orchestrator.drain()

    // The second order meets the slot that the first one took: each has its own idempotency key.
    expect(statuses).toEqual([200, 200, 409])
    expect((await db.select().from(idempotencyKeys)).map((row) => row.playerId)).toEqual([playerId])
    expect((await db.select().from(players)).map((row) => row.lastSeenAt)).toEqual([clock.now()])
    expect(await db.select().from(playerConnectionDays)).toHaveLength(1)
    expect(await countRealActivePlayers(db, clock.now())).toBe(0)
  })
})
