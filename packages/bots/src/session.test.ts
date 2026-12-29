import type { BotProfileConfig } from '@beltwork/game-config'
import { loadGameCatalog } from '@beltwork/game-config/loader'
import { describe, expect, it } from 'vitest'
import type { ChatMessage } from '@beltwork/contracts'
import { parseCharacter } from './character/create.js'
import type { BotState, LanguageModel } from './ports.js'
import { runBotSession, type BotSessionInput } from './session.js'
import {
  asteroid,
  AT,
  hoursLater,
  profileWith,
  strategyWith,
  viewWith,
} from './test-support/fixtures.js'
import {
  constantRandom,
  FakeGame,
  fakeTimer,
  memoryRecorder,
  scriptedModel,
} from './test-support/session.js'

const catalog = await loadGameCatalog()
const SESSION_MS = 30 * 60_000

const character = { personality: 'You mumble.', backstory: 'You fixed cranes.' }

const strategyText = (memory = 'the plan') =>
  JSON.stringify({ ...strategyWith({ plan: 'mine metals', mine: ['metals'] }), memory })

const said = (id: number, body: string, is_own = false): ChatMessage => ({
  id,
  author_id: null,
  author_name: is_own ? 'Orbit' : 'Nova',
  body,
  sent_at: hoursLater(-1),
  is_own,
})

function setUp(
  model: LanguageModel | null,
  change: Partial<BotSessionInput> & { readonly profileChange?: Partial<BotProfileConfig> } = {},
) {
  const { profileChange, ...input } = change
  const game = new FakeGame(viewWith({ asteroids: [asteroid('a', { metals: 1 })], rigs: 2 }))
  const recorder = memoryRecorder()
  const saved: BotState[] = []
  const timer = fakeTimer()
  const run = () =>
    runBotSession({
      profile: profileWith(catalog, {
        acts_per_session: { min: 3, max: 3 },
        chat_calls_per_session: { min: 2, max: 2 },
        ...profileChange,
      }),
      displayName: 'Orbit',
      catalog,
      state: { character, memory: 'old memory', strategy: null, lastChatMessageId: null },
      chats: false,
      endsAt: AT + SESSION_MS,
      api: game,
      model,
      takeAiCall: () => Promise.resolve(true),
      recorder,
      timer,
      random: constantRandom(),
      saveState: (state) => {
        saved.push(state)
        return Promise.resolve()
      },
      ...input,
    })
  const source = () => recorder.actions.find(({ kind }) => kind === 'strategy')?.detail.source
  return { game, recorder, saved, timer, run, source }
}

describe('the strategy of a session', () => {
  it('asks the model once, plays its answer and stores it with the memory', async () => {
    const model = scriptedModel(strategyText())
    const { game, recorder, saved, run, source } = setUp(model)
    game.journal = Array.from({ length: 60 }, (_, index) => `event number ${String(index)}.`)
    const result = await run()

    expect(result.end).toBe('completed')
    expect(source()).toBe('model')
    expect(model.requests).toHaveLength(1)
    // Two pages of the journal, up to the number of the config.
    expect(model.requests[0]?.prompt).toContain('event number 39.')
    expect(model.requests[0]?.prompt).not.toContain('event number 40.')
    expect(model.requests[0]?.prompt).toContain('old memory')
    expect(recorder.calls).toMatchObject([
      {
        purpose: 'strategy',
        model: 'scripted/model',
        status: 'ok',
        parsed: { strategy: { plan: 'mine metals' } },
        memoryBefore: 'old memory',
        memoryAfter: 'the plan',
        usage: { inputTokens: 10 },
      },
    ])
    expect(result.state).toMatchObject({ memory: 'the plan', strategy: { mine: ['metals'] } })
    expect(saved).toEqual([result.state])
    expect(game.routes).toContain('POST /v1/mining/operations')
  })

  it('plays the default of the archetype without a model, and records no call', async () => {
    const { recorder, saved, run, source } = setUp(null, { chats: true })
    expect((await run()).end).toBe('completed')
    expect(source()).toBe('default')
    expect(recorder.calls).toEqual([])
    expect(saved).toEqual([])
  })

  it('starts a new bot with the default plan, and changes only what the model answers', async () => {
    const model = scriptedModel(
      JSON.stringify({ plan: 'more water', mine: ['water'], build: null }),
    )
    const { run } = setUp(model)
    const { strategy } = (await run()).state
    const fallback = catalog.config.bots.default_strategies[profileWith(catalog).archetype]
    expect(strategy).toEqual({ ...fallback, plan: 'more water', mine: ['water'] })
    expect(model.requests[0]?.prompt).toContain(JSON.stringify(fallback))
    expect(model.requests[0]?.prompt).toContain('This is your first session')
  })

  it('asks a second time after an answer of no use', async () => {
    const { recorder, run, source } = setUp(scriptedModel('Hm.', strategyText()))
    await run()
    expect(recorder.calls.map(({ status }) => status)).toEqual(['invalid_output', 'ok'])
    expect(source()).toBe('model')
  })

  it.each([
    ['an answer that is no strategy', scriptedModel('I would mine.'), 'invalid_output', 2],
    ['a model that throws', scriptedModel(new Error('boom')), 'error', 2],
    [
      'a timeout',
      scriptedModel({ kind: 'failure', reason: 'timeout', message: 'slow', usage: null }),
      'timeout',
      1,
    ],
  ])(
    'falls back after %s: the stored strategy, or else the default',
    async (_name, model, status, attempts) => {
      const stored = strategyWith({ plan: 'last time', mine: ['water'] })
      const state = { character, memory: 'kept', strategy: stored, lastChatMessageId: null }
      const withStored = setUp(model, { state })
      const result = await withStored.run()
      expect(withStored.source()).toBe('stored')
      expect(withStored.recorder.calls).toMatchObject(
        Array(attempts).fill({ status, memoryAfter: 'kept' }),
      )
      expect(result.state).toEqual(state)

      const fresh = setUp(model)
      await fresh.run()
      expect(fresh.source()).toBe('default')
    },
  )

  it('records a call that the daily budget refused, without calling the model', async () => {
    const model = scriptedModel(strategyText())
    const { recorder, run, source } = setUp(model, { takeAiCall: () => Promise.resolve(false) })
    await run()
    expect(model.requests).toEqual([])
    expect(recorder.calls).toMatchObject([{ status: 'budget', responseText: null }])
    expect(source()).toBe('default')
  })
})

describe('the character of a bot', () => {
  const nobody: BotState = { character: null, memory: '', strategy: null, lastChatMessageId: null }

  it('is written once, before the first strategy, and stored', async () => {
    const model = scriptedModel(JSON.stringify(character), strategyText())
    const { recorder, saved, run } = setUp(model, { state: nobody })
    const { state } = await run()
    expect(recorder.calls.map(({ purpose }) => purpose)).toEqual(['character', 'strategy'])
    expect(saved[0]).toEqual({ ...nobody, character })
    expect(state.character).toEqual(character)
    const { lore, traits } = catalog.config.bots.characters
    expect(model.requests[0]?.system).toContain(lore)
    for (const { name } of traits) {
      expect(model.requests[0]?.prompt).toContain(`- ${name}: `)
    }
  })

  it('stays open when the model gives none, and the session goes on', async () => {
    const { recorder, run, source } = setUp(
      scriptedModel('No.', '{"personality": " "}', strategyText()),
      {
        state: nobody,
      },
    )
    expect((await run()).state.character).toBeNull()
    expect(recorder.calls.map(({ purpose, status }) => [purpose, status])).toEqual([
      ['character', 'invalid_output'],
      ['character', 'invalid_output'],
      ['strategy', 'ok'],
    ])
    expect(source()).toBe('model')
  })

  it('is no longer than the config allows', () => {
    const limits = { personality_max_chars: 5, backstory_max_chars: 4 }
    expect(parseCharacter(JSON.stringify(character), limits)).toEqual({
      personality: 'You m',
      backstory: 'You ',
    })
  })
})

describe('the course of a session', () => {
  it('spreads its acts until the end', async () => {
    const { timer, run } = setUp(null)
    await run()
    expect(timer.sleeps).toEqual([AT, AT + SESSION_MS / 4, AT + (3 * SESSION_MS) / 4])
  })

  it('stops at once when the process is stopping', async () => {
    const timer = fakeTimer({ stopAfter: 1 })
    const { recorder, run } = setUp(null, { timer })
    expect((await run()).end).toBe('interrupted')
    expect(timer.sleeps).toHaveLength(2)
    expect(recorder.actions.filter(({ kind }) => kind === 'launch_rig')).toHaveLength(2)
  })

  it('drops what is left when it runs past its end', async () => {
    const timer = fakeTimer()
    const { game, run } = setUp(null, { timer })
    timer.advance(2 * SESSION_MS)
    expect((await run()).end).toBe('completed')
    expect(game.commands).toEqual([])
  })

  it('goes on when the API fails', async () => {
    const { game, recorder, timer, run } = setUp(null)
    game.overrides.set('GET /v1/station', new Error('500'))
    expect((await run()).end).toBe('completed')
    expect(timer.sleeps).toHaveLength(3)
    expect(recorder.actions.filter(({ outcome }) => outcome === 'error')).toHaveLength(3)
  })
})

describe('the chat of a session', () => {
  const chatText = (message: string | null, memory_note: string | null = null) =>
    JSON.stringify({ message, memory_note })

  it('answers what others wrote, keeps the note, and does not talk to itself', async () => {
    const model = scriptedModel(strategyText(), chatText('Yes, I am a bot.', 'Nova asks'))
    const { game, recorder, run } = setUp(model, { chats: true })
    game.chat = [said(7, 'Orbit, are you a bot?')]
    const result = await run()

    expect(game.chat.at(-1)?.body).toBe('Yes, I am a bot.')
    expect(model.requests.map(({ purpose }) => purpose)).toEqual(['strategy', 'chat'])
    expect(model.requests[1]?.prompt).toContain('are you a bot?')
    expect(model.requests[1]?.prompt).toContain('the plan')
    expect(recorder.actions.filter(({ kind }) => kind === 'chat')).toMatchObject([
      { outcome: 'ok', detail: { body: 'Yes, I am a bot.' } },
      { outcome: 'skipped', code: 'own_message_last' },
    ])
    expect(result.state).toMatchObject({
      memory: 'the plan\n[chat] Nova asks',
      lastChatMessageId: 8,
    })
  })

  it.each([
    ["No, I'm not a bot", 'claims_human'],
    ['Nope!', 'claims_human'],
    ['look at www.example.com', 'link'],
    [null, 'silent'],
  ])('does not send %j', async (message, code) => {
    const { game, recorder, run } = setUp(scriptedModel(strategyText(), chatText(message)), {
      chats: true,
    })
    game.chat = [said(1, 'hello, is Orbit a bot?')]
    await run()
    expect(game.chat).toHaveLength(1)
    expect(recorder.actions.filter(({ kind }) => kind === 'chat')).toMatchObject([
      { outcome: 'skipped', code },
      { outcome: 'skipped', code },
    ])
  })

  it('records a refused message', async () => {
    const { game, recorder, run } = setUp(scriptedModel(strategyText(), chatText('hi all')), {
      chats: true,
      profileChange: { chat_calls_per_session: { min: 1, max: 1 } },
    })
    game.chat = [said(1, 'hello')]
    game.overrides.set('POST /v1/chat/messages', { status: 429, error: 'chat_too_fast' })
    await run()
    expect(recorder.actions.filter(({ kind }) => kind === 'chat')).toMatchObject([
      { outcome: 'refused', code: 'chat_too_fast' },
    ])
  })

  it('stays within the calls of the config, and does not chat when the bot does not', async () => {
    const chatty = { profileChange: { chat_calls_per_session: { min: 10, max: 10 } } }
    const quiet = scriptedModel(strategyText(), chatText(null))
    const many = setUp(quiet, { chats: true, ...chatty })
    many.game.chat = [said(1, 'hello')]
    await many.run()
    expect(quiet.requests).toHaveLength(1 + catalog.config.bots.ai.max_chat_calls_per_session)

    const silent = scriptedModel(strategyText())
    const none = setUp(silent, { chats: false, ...chatty })
    none.game.chat = [said(1, 'hello')]
    await none.run()
    expect(silent.requests).toHaveLength(1)
  })
})
