import {
  runBotSession,
  type AiCallRecord,
  type BotActionRecord,
  type BotState,
  type LanguageModel,
} from '@beltwork/bots'
import { stationRoutes } from '@beltwork/contracts'
import type { BotProfileConfig } from '@beltwork/game-config'
import { beforeEach, describe, expect, it } from 'vitest'
import { bootstrapWorld } from '../services/world-bootstrap.service.js'
import { seededRandom, testBotsConfig } from '../test/botFixtures.js'
import { runDueEvents } from '../test/dueEvents.js'
import { createTestClock } from '../test/testClock.js'
import { clearTestDatabase } from '../test/testDatabase.js'
import { repositoryGameConfig } from '../test/testGameConfig.js'
import { buildTestServerWithServices } from '../test/testServer.js'
import { createBot, signInBot } from './bot-accounts.js'
import { botRemoteAddress, createInjectedGameApi } from './game-api.js'

const HOUR_MS = 3_600_000
const SESSION_MS = 30 * 60_000

const bots = testBotsConfig()

/** A model that writes a character, plans the default strategy of an archetype in a code fence, and greets the chat. */
function scriptedModel(profile: BotProfileConfig): LanguageModel {
  const strategy = bots.default_strategies[profile.archetype]
  const answers = {
    character: JSON.stringify({ personality: 'You mumble.', backstory: 'You fixed cranes.' }),
    strategy: `\`\`\`json\n${JSON.stringify({ ...strategy, memory: 'keep going' })}\n\`\`\``,
    chat: JSON.stringify({ message: 'Anyone selling water?', memory_note: null }),
  }
  return {
    name: 'scripted/model',
    complete: ({ purpose }) =>
      Promise.resolve({
        kind: 'answer',
        text: answers[purpose],
        usage: { inputTokens: 1, cachedInputTokens: 0, outputTokens: 1 },
      }),
  }
}

/** Plays two sessions a day against the real server, with the worker's events in between. */
async function playDays(profile: BotProfileConfig, days: number) {
  const clock = createTestClock()
  const { app, services } = buildTestServerWithServices({
    ...repositoryGameConfig,
    clock,
    checkReadiness: () => Promise.resolve(),
  })
  await bootstrapWorld(services)
  const random = seededRandom(7)
  const bot = await createBot(services, { ...bots, profiles: [profile] }, random)
  const actions: BotActionRecord[] = []
  const calls: AiCallRecord[] = []
  let state: BotState = { character: null, memory: '', strategy: null, lastChatMessageId: null }

  const apiUntil = async (until: Date) =>
    createInjectedGameApi({
      app,
      cookie: await signInBot(services, bot.playerId, until),
      remoteAddress: botRemoteAddress(bot.playerId),
    })

  for (let session = 0; session < 2 * days; session += 1) {
    const endsAt = clock.now().getTime() + SESSION_MS
    const result = await runBotSession({
      profile,
      displayName: bot.displayName,
      catalog: services.catalog,
      state,
      chats: true,
      endsAt,
      api: await apiUntil(new Date(endsAt)),
      model: scriptedModel(profile),
      takeAiCall: () => Promise.resolve(true),
      recorder: {
        action: (record) => {
          actions.push(record)
          return Promise.resolve()
        },
        aiCall: (record) => {
          calls.push(record)
          return Promise.resolve()
        },
      },
      timer: {
        now: () => clock.now().getTime(),
        sleepUntil: async (at) => {
          clock.set(new Date(Math.max(at, clock.now().getTime())))
          await runDueEvents(services)
          return true
        },
      },
      random,
      saveState: () => Promise.resolve(),
    })
    expect(result.end).toBe('completed')
    ;({ state } = result)
    // The night and the working day: an hour at a time, as the worker would see it.
    for (let hour = 0; hour < 11; hour += 1) {
      clock.advance(HOUR_MS)
      await runDueEvents(services)
    }
  }

  const api = await apiUntil(clock.now())
  const station = await api.request(stationRoutes.getStation, {})
  await app.close()
  if (station.status !== 200) {
    throw new Error('the bot cannot read its station')
  }
  return { actions, calls, state, station: station.body }
}

/** The credits that the hubs paid the bot for what it sold. */
function tradeProceeds(actions: readonly BotActionRecord[]): number {
  return actions
    .filter(({ kind, outcome }) => kind === 'trade' && outcome === 'ok')
    .reduce((total, { detail }) => total + Number(detail.proceeds_credits ?? 0), 0)
}

/** The commands of a kind that succeeded. */
function done(actions: readonly BotActionRecord[], ...kinds: string[]): number {
  return actions.filter(({ kind, outcome }) => outcome === 'ok' && kinds.includes(kind)).length
}

describe.runIf(process.env.RUN_DB_TESTS === '1')('a bot on the real server', () => {
  beforeEach(clearTestDatabase)

  it.each(bots.profiles.map((profile) => [profile.id, profile] as const))(
    'makes the station of a %s grow over eight days, with few refusals',
    async (_id, profile) => {
      // Eight days, not four: with the small first rigs (`rig_cargo_units`), a bot spends its
      // starting credits on its first buildings and has earned them back only after about a week.
      const { actions, calls, state, station } = await playDays(profile, 8)
      const commands = actions.filter(({ outcome }) => outcome === 'ok' || outcome === 'refused')
      const refused = commands.filter(({ outcome }) => outcome === 'refused')
      expect(actions.filter(({ outcome }) => outcome === 'error')).toEqual([])
      expect(refused.length / commands.length).toBeLessThan(0.05)
      expect(done(actions, 'launch_rig')).toBeGreaterThan(8)
      expect(done(actions, 'build', 'upgrade')).toBeGreaterThan(5)
      expect(done(actions, 'trade')).toBeGreaterThan(1)
      // What it earned, not its balance, which falls with every purchase for the next building.
      expect(tradeProceeds(actions)).toBeGreaterThan(
        repositoryGameConfig.catalog.config.newStation.starting_credits,
      )
      const planned = bots.default_strategies[profile.archetype].build.slice(0, 5)
      expect(
        planned.filter(
          ({ building, level }) =>
            !station.buildings.some(
              (placed) => placed.building_type === building && placed.level >= level,
            ),
        ),
      ).toEqual([])
      expect(calls.length).toBeGreaterThan(0)
      expect(calls.every(({ status }) => status === 'ok')).toBe(true)
      expect(done(actions, 'chat')).toBeGreaterThan(0)
      expect(state.memory).toBe('keep going')
    },
    180_000,
  )
})
