import type { BotProfileConfig, GameCatalog } from '@beltwork/game-config'
import type {
  BotSessionRecorder,
  BotState,
  GameApi,
  LanguageModel,
  Random01,
  SessionTimer,
  TakeAiCall,
} from './ports.js'
import { apiChatClient } from './chat/client.js'
import { createCharacter } from './character/create.js'
import { talk } from './chat/talk.js'
import { drawInteger } from './game/pick.js'
import { gameRules, type StationLack } from './game/rules.js'
import { act, look, type PlayContext } from './play/act.js'
import { Actions } from './play/actions.js'
import { modelAsker } from './play/askModel.js'
import { scheduleSession } from './play/schedule.js'
import { chooseStrategy } from './strategy/choose.js'

/** One play session of one bot. */
export interface BotSessionInput {
  readonly profile: BotProfileConfig
  readonly displayName: string
  readonly catalog: GameCatalog
  readonly state: BotState
  /** Whether this bot chats, drawn once from its profile's `chat_permille`. */
  readonly chats: boolean
  /** When the session ends, in epoch milliseconds. */
  readonly endsAt: number
  readonly api: GameApi
  /** `null` when no model is configured: the bot plays its archetype's default strategy. */
  readonly model: LanguageModel | null
  readonly takeAiCall: TakeAiCall
  readonly recorder: BotSessionRecorder
  readonly timer: SessionTimer
  readonly random: Random01
  /** Stores the state whenever it changes, so that a stopped process loses nothing. */
  readonly saveState: (state: BotState) => Promise<void>
}

/** How a session ended. */
export interface BotSessionResult {
  readonly state: BotState
  /** `interrupted` when `sleepUntil` said that the process is stopping. */
  readonly end: 'completed' | 'interrupted'
}

/**
 * Plays one session: has the model write the character of a bot that has none, asks it for the
 * strategy, acts on the strategy with the deterministic rules several times until `endsAt`, and
 * chats in between when the bot does.
 *
 * A refused command or a failed model call never ends a session.
 */
export async function runBotSession(input: BotSessionInput): Promise<BotSessionResult> {
  const { profile, catalog, api, timer, random, recorder, endsAt, saveState } = input
  const rules = gameRules(catalog)
  const actions = new Actions(recorder, timer, random, profile.mistake_permille)
  const ask =
    input.model === null
      ? null
      : modelAsker({ model: input.model, takeAiCall: input.takeAiCall, recorder, timer })
  const base = {
    api,
    rules,
    profile,
    fallback: catalog.config.bots.default_strategies[profile.archetype],
    actions,
    timer,
    random,
    lacks: new Set<StationLack>(),
  }

  let state = input.state
  const save = async (change: Partial<BotState>): Promise<void> => {
    const next = { ...state, ...change }
    const changed =
      next.character !== state.character ||
      next.memory !== state.memory ||
      next.strategy !== state.strategy ||
      next.lastChatMessageId !== state.lastChatMessageId
    state = next
    if (changed) {
      await saveState(state)
    }
  }

  if (ask !== null && state.character === null) {
    const { displayName } = input
    await save({ character: await createCharacter({ ask, catalog, profile, displayName, random }) })
  }

  const lookForStrategy: PlayContext = { ...base, strategy: base.fallback }
  const chosen = await chooseStrategy({
    context: base,
    ask,
    view: ask === null ? null : await look(lookForStrategy),
    stored: state.strategy,
    memory: state.memory,
    endsAt,
  })
  if (chosen.source === 'model') {
    await save({ strategy: chosen.strategy, memory: chosen.memory })
  }
  const context: PlayContext = { ...base, strategy: chosen.strategy }

  const chat = apiChatClient(api)
  const events = scheduleSession({
    startsAt: timer.now(),
    endsAt,
    acts: drawInteger(profile.acts_per_session, random),
    chats:
      ask !== null && input.chats
        ? Math.min(
            drawInteger(profile.chat_calls_per_session, random),
            catalog.config.bots.ai.max_chat_calls_per_session,
          )
        : 0,
    random,
  })
  for (const event of events) {
    if (!(await timer.sleepUntil(event.at))) {
      return { state, end: 'interrupted' }
    }
    // A slow model or API can carry the session past its end: what is left is dropped.
    if (timer.now() > endsAt) {
      break
    }
    if (event.kind === 'act') {
      await act(context)
      continue
    }
    if (ask === null) {
      continue
    }
    const outcome = await talk({
      chat,
      ask,
      actions,
      catalog,
      profile,
      displayName: input.displayName,
      character: state.character,
      memory: state.memory,
      lastChatMessageId: state.lastChatMessageId,
      look: () => look(context),
    })
    await save({ memory: outcome.memory, lastChatMessageId: outcome.lastChatMessageId })
  }
  return { state, end: 'completed' }
}
