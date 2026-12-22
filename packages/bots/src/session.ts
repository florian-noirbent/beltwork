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
 * Plays one session: asks the strategy model once, acts on the strategy with the deterministic
 * rules several times until `endsAt`, and chats in between when the bot does.
 *
 * A refused command or a failed model call never ends a session.
 */
export function runBotSession(input: BotSessionInput): Promise<BotSessionResult> {
  return Promise.reject(new Error(`not implemented: ${input.profile.id}`))
}
