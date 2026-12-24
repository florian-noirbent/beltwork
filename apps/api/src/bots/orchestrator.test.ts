import type { BotSessionInput, BotSessionResult } from '@beltwork/bots'
import { asc, eq } from 'drizzle-orm'
import { describe, expect, it, vi } from 'vitest'
import { db } from '../db/client.js'
import { botActions, botPlayers, botSessions } from '../db/schema.js'
import { createTestServices } from '../test/createTestServices.js'
import {
  finishAtOnce,
  insertBot,
  readBot,
  seededRandom,
  testBotsConfig,
  testBotsDeps,
} from '../test/botFixtures.js'
import { createDeferred } from '../test/rowLocks.js'
import { createTestClock } from '../test/testClock.js'
import { clearTestDatabase } from '../test/testDatabase.js'
import { BotOrchestrator, POPULATION_INTERVAL_MS } from './orchestrator.js'
import type { BotsDeps } from './play-session.js'

// The population is left alone: the tests insert their own bots.
const reconcilePopulation = vi.hoisted(() => vi.fn(() => Promise.resolve()))
vi.mock('./population-loop.js', () => ({ reconcilePopulation }))

const MINUTE_MS = 60_000
const HOUR_MS = 60 * MINUTE_MS
const DAY_MS = 24 * HOUR_MS

/** A world and a function that starts the bots process on it. */
async function world(population: Parameters<typeof testBotsConfig>[0] = {}) {
  await clearTestDatabase()
  const clock = createTestClock()
  const services = createTestServices({ clock })
  const config = testBotsConfig({ max_concurrent_sessions: 3, ...population })
  return {
    clock,
    services,
    ago: (ms: number) => new Date(clock.now().getTime() - ms),
    boot: (runSession: BotsDeps['runSession'] = finishAtOnce, seed = 1) => {
      const stop = new AbortController()
      const deps = testBotsDeps({ services, config, runSession, random: seededRandom(seed) })
      return { deps, stop, orchestrator: new BotOrchestrator(deps, stop.signal) }
    },
  }
}

/** A session function that plays until the test ends the sessions. */
function heldSessions() {
  const release = createDeferred()
  const inputs: BotSessionInput[] = []
  const runSession = async (input: BotSessionInput): Promise<BotSessionResult> => {
    inputs.push(input)
    await release.promise
    return { state: input.state, end: 'completed' }
  }
  return { inputs, runSession, release: () => release.resolve() }
}

const readSessions = () => db.select().from(botSessions).orderBy(asc(botSessions.startedAt))

describe.runIf(process.env.RUN_DB_TESTS === '1')('BotOrchestrator', () => {
  it('plays a due session with the state of the bot, stores its outcome and plans the next one', async () => {
    const { clock, ago, boot } = await world()
    const { orchestrator, deps } = boot((input) => {
      expect(input).toMatchObject({
        displayName: 'Bot',
        chats: true,
        model: null,
        state: {
          character: null,
          memory: 'old plan',
          strategy: { build: [] },
          lastChatMessageId: 7,
        },
      })
      expect(input.profile.id).toBe('market_hauler')
      return Promise.resolve({
        state: {
          character: { personality: 'mum\0bles', backstory: 'cranes' },
          memory: 'new\0 plan',
          strategy: { build: ['a\0'] },
          lastChatMessageId: 9,
        },
        end: 'completed',
      })
    })
    await orchestrator.step()
    const playerId = await insertBot({
      createdAt: ago(DAY_MS),
      profileId: 'market_hauler',
      chats: true,
      memory: 'old plan',
      strategy: { build: [] },
      lastChatMessageId: 7,
      nextSessionAt: ago(1000),
      nextSessionMinutes: 25,
    })

    await orchestrator.step()
    await orchestrator.drain()

    const [session] = await readSessions()
    expect(session).toMatchObject({ playerId, status: 'completed', error: null })
    expect(session.startedAt).toEqual(clock.now())
    const length = session.plannedEndAt.getTime() - session.startedAt.getTime()
    expect(length).toBeGreaterThanOrEqual(25 * MINUTE_MS)
    expect(length).toBeLessThan(26 * MINUTE_MS)
    const bot = await readBot(playerId)
    expect(bot).toMatchObject({
      character: { personality: 'mumbles', backstory: 'cranes' },
      memory: 'new plan',
      strategy: { build: ['a'] },
      lastChatMessageId: 9,
    })
    expect(bot.nextSessionAt?.getTime()).toBeGreaterThanOrEqual(
      session.plannedEndAt.getTime() + 90 * MINUTE_MS,
    )
    expect(deps.metrics.sessionsFinished.get({ status: 'completed' })).toBe(1)
    expect(deps.metrics.sessionsRunning.get({})).toBe(0)
  })

  it('stores a failed session with its error, and the last state the bot saved', async () => {
    const { ago, boot } = await world()
    const { orchestrator, deps } = boot(async (input) => {
      await input.saveState({
        character: null,
        memory: 'halfway',
        strategy: null,
        lastChatMessageId: null,
      })
      throw new Error('the behaviour broke')
    })
    await orchestrator.step()
    const playerId = await insertBot({ createdAt: ago(DAY_MS), nextSessionAt: ago(0) })

    await orchestrator.step()
    await orchestrator.drain()

    expect((await readSessions())[0]).toMatchObject({
      status: 'failed',
      error: 'the behaviour broke',
    })
    expect((await readBot(playerId)).memory).toBe('halfway')
    expect(deps.metrics.sessionsFinished.get({ status: 'failed' })).toBe(1)
  })

  it('plays at most the configured number of sessions at once, and never two of one bot', async () => {
    const { clock, ago, boot } = await world()
    const { inputs, runSession, release } = heldSessions()
    const { orchestrator } = boot(runSession)
    await orchestrator.step()
    for (let index = 0; index < 5; index += 1) {
      await insertBot({ createdAt: ago(DAY_MS), nextSessionAt: ago(index * 1000) })
    }

    await orchestrator.step()
    await orchestrator.step()
    expect(orchestrator.runningSessions).toBe(3)

    release()
    await orchestrator.drain()
    clock.advance(1000)
    await orchestrator.step()
    await orchestrator.drain()
    expect(inputs).toHaveLength(5)
    const sessions = await readSessions()
    expect(new Set(sessions.map((session) => session.playerId)).size).toBe(5)
  })

  it('marks the sessions of a crashed process as interrupted, and no session of its own', async () => {
    const { clock, ago, boot } = await world()
    const playerId = await insertBot({
      createdAt: ago(DAY_MS),
      nextSessionAt: new Date(clock.now().getTime() + HOUR_MS),
    })
    await db.insert(botSessions).values([
      { playerId, startedAt: ago(HOUR_MS), plannedEndAt: ago(30 * MINUTE_MS) },
      {
        playerId,
        startedAt: ago(MINUTE_MS),
        plannedEndAt: new Date(clock.now().getTime() + HOUR_MS),
      },
    ])
    const { runSession, release } = heldSessions()
    const { orchestrator } = boot(runSession)

    await orchestrator.step()
    const abandoned = await readSessions()
    expect(abandoned.map(({ status, endedAt }) => ({ status, endedAt }))).toEqual([
      { status: 'interrupted', endedAt: ago(30 * MINUTE_MS) },
      { status: 'interrupted', endedAt: clock.now() },
    ])

    clock.advance(HOUR_MS)
    await orchestrator.step()
    clock.advance(2 * MINUTE_MS)
    await orchestrator.step()
    expect((await readSessions()).at(-1)?.status).toBe('running')
    release()
    await orchestrator.drain()
  })

  it('spreads the sessions that fell due during a long stop over the hours of their profiles', async () => {
    const { clock, ago, boot } = await world({ max_concurrent_sessions: 100 })
    for (let index = 0; index < 20; index += 1) {
      await insertBot({ createdAt: ago(9 * DAY_MS), nextSessionAt: ago((index + 1) * HOUR_MS) })
    }
    const { orchestrator } = boot()

    await orchestrator.step()

    expect(await readSessions()).toEqual([])
    const bots = await db.select().from(botPlayers)
    const starts = bots.map((bot) => bot.nextSessionAt?.getTime() ?? 0)
    expect(Math.min(...starts)).toBeGreaterThanOrEqual(clock.now().getTime())
    expect(
      new Set(starts.map((start) => Math.floor(start / (10 * MINUTE_MS)))).size,
    ).toBeGreaterThan(8)
  })

  it('plans a session again that waited too long for a free place', async () => {
    const { clock, ago, boot } = await world()
    const { orchestrator } = boot()
    await orchestrator.step()
    const playerId = await insertBot({
      createdAt: ago(DAY_MS),
      nextSessionAt: ago(31 * MINUTE_MS),
    })

    await orchestrator.step()

    expect(await readSessions()).toEqual([])
    expect((await readBot(playerId)).nextSessionAt?.getTime()).toBeGreaterThan(
      clock.now().getTime() - 1,
    )
  })

  it('ends the sessions when it is stopped, and starts no other', async () => {
    const { clock, ago, boot } = await world()
    const { orchestrator, stop } = boot(async (input) => {
      const goesOn = await input.timer.sleepUntil(input.timer.now() + HOUR_MS)
      return {
        state: { character: null, memory: 'saved', strategy: null, lastChatMessageId: null },
        end: goesOn ? 'completed' : 'interrupted',
      }
    })
    await orchestrator.step()
    const playerId = await insertBot({ createdAt: ago(DAY_MS), nextSessionAt: ago(0) })
    await orchestrator.step()
    await insertBot({ createdAt: ago(DAY_MS), nextSessionAt: ago(0) })

    stop.abort()
    await orchestrator.step()
    await orchestrator.drain()

    const sessions = await readSessions()
    expect(sessions).toHaveLength(1)
    expect(sessions[0]).toMatchObject({ status: 'interrupted', endedAt: clock.now() })
    expect((await readBot(playerId)).memory).toBe('saved')
  })

  it('frees a bot whose session ended without being stored', async () => {
    const { clock, ago, boot } = await world()
    const { orchestrator } = boot()
    await orchestrator.step()
    const playerId = await insertBot({ createdAt: ago(DAY_MS), nextSessionAt: ago(0) })
    await db
      .insert(botSessions)
      .values({ playerId, startedAt: ago(HOUR_MS), plannedEndAt: ago(MINUTE_MS) })

    clock.advance(MINUTE_MS)
    await orchestrator.step()
    await orchestrator.drain()

    expect((await readSessions()).map((session) => session.status)).toEqual([
      'interrupted',
      'completed',
    ])
  })

  it('runs the population loop at its first step, and then once a day', async () => {
    const { clock, boot } = await world()
    const { orchestrator } = boot()
    reconcilePopulation.mockClear()

    await orchestrator.step()
    clock.advance(POPULATION_INTERVAL_MS - 1)
    await orchestrator.step()
    expect(reconcilePopulation).toHaveBeenCalledTimes(1)

    clock.advance(1)
    await orchestrator.step()
    expect(reconcilePopulation).toHaveBeenCalledTimes(2)
  })

  it('tries a failed run of the population loop again after a minute', async () => {
    const { clock, boot } = await world()
    const { orchestrator } = boot()
    reconcilePopulation.mockClear()
    reconcilePopulation.mockRejectedValueOnce(new Error('no database'))

    await orchestrator.step()
    clock.advance(MINUTE_MS - 1)
    await orchestrator.step()
    expect(reconcilePopulation).toHaveBeenCalledTimes(1)

    clock.advance(1)
    await orchestrator.step()
    expect(reconcilePopulation).toHaveBeenCalledTimes(2)
  })

  it('deletes the records older than the retention, with their actions, once a day', async () => {
    const { clock, ago, boot } = await world()
    const playerId = await insertBot({
      createdAt: ago(90 * DAY_MS),
      nextSessionAt: new Date(clock.now().getTime() + 90 * DAY_MS),
    })
    const insertSession = async (startedAt: Date) => {
      const [session] = await db
        .insert(botSessions)
        .values({ playerId, startedAt, plannedEndAt: startedAt, status: 'completed' })
        .returning()
      await db.insert(botActions).values({
        sessionId: session.id,
        at: startedAt,
        kind: 'scan',
        outcome: 'ok',
        reason: 'test',
        detail: {},
      })
      return session.id
    }
    await insertSession(ago(31 * DAY_MS))
    const kept = await insertSession(ago(29 * DAY_MS))
    const { orchestrator } = boot()

    await orchestrator.step()
    expect((await readSessions()).map((session) => session.id)).toEqual([kept])
    expect(await db.$count(botActions, eq(botActions.sessionId, kept))).toBe(1)
    expect(await db.$count(botActions)).toBe(1)

    clock.advance(DAY_MS - 1)
    await insertSession(ago(40 * DAY_MS))
    await orchestrator.step()
    expect(await readSessions()).toHaveLength(2)
    clock.advance(1)
    await orchestrator.step()
    expect(await readSessions()).toHaveLength(1)
  })
})
