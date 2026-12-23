import type { RouteContract, RouteResponses } from '@beltwork/contracts'
import type { z } from 'zod'

/**
 * What a bot session needs from the process that runs it. The behaviour (`runBotSession`) is
 * written against these ports only, so it plays the same through the live API, a test server or a
 * fake.
 */

/** The value a caller passes for one declared input of a route, before validation. */
type RequestInput<
  Route extends RouteContract,
  Input extends 'params' | 'query' | 'body',
> = Route extends { readonly [Key in Input]: infer Schema extends z.ZodType }
  ? { readonly [Key in Input]: z.input<Schema> }
  : unknown

/** The inputs of a request to a route: only those its contract declares. */
export type GameRequest<Route extends RouteContract> = RequestInput<Route, 'params'> &
  RequestInput<Route, 'query'> &
  RequestInput<Route, 'body'>

/** The answer of a route: its status, and the body its contract gives for that status. */
export type GameReply<Route extends RouteContract> = {
  [Status in keyof RouteResponses<Route> & number]: {
    readonly status: Status
    readonly body: RouteResponses<Route>[Status]
  }
}[keyof RouteResponses<Route> & number]

/**
 * The public HTTP API, signed in as the bot. A bot has no other way to act on the game, so every
 * rule, lock and limit of a player applies to it.
 */
export interface GameApi {
  /**
   * Sends one request. The implementation adds the session and, on an idempotent route, a fresh
   * idempotency key.
   *
   * @throws Error when the API answers something the contract does not declare (a 500, say).
   */
  request<Route extends RouteContract>(
    route: Route,
    inputs: GameRequest<Route>,
  ): Promise<GameReply<Route>>
}

/** Why a bot asks the language model. */
export type AiCallPurpose = 'character' | 'strategy' | 'chat'

/** One request to a language model that must answer a JSON object. */
export interface LanguageModelRequest {
  readonly purpose: AiCallPurpose
  /** The stable part of the prompt: rules, game documentation. The same for many calls. */
  readonly system: string
  /** The part that changes with every call. */
  readonly prompt: string
  /** JSON Schema of the answer, for the providers that can enforce it. */
  readonly schema: Readonly<Record<string, unknown>>
}

/** Token counts of a call, `null` where the provider reports none. */
export interface LanguageModelUsage {
  readonly inputTokens: number | null
  readonly cachedInputTokens: number | null
  readonly outputTokens: number | null
}

/** What came back. `text` is not validated: the behaviour parses it. */
export type LanguageModelResult =
  | { readonly kind: 'answer'; readonly text: string; readonly usage: LanguageModelUsage }
  | {
      readonly kind: 'failure'
      readonly reason: 'refused' | 'truncated' | 'timeout' | 'rate_limited' | 'error'
      readonly message: string
      readonly usage: LanguageModelUsage | null
    }

/** A language model behind the configured endpoint. It never throws: it answers a failure. */
export interface LanguageModel {
  /** Provider and model, for the records: `anthropic/claude-haiku-5-5`. */
  readonly name: string
  complete(request: LanguageModelRequest): Promise<LanguageModelResult>
}

/** What became of the model's answer. `budget` is a call that the daily limit prevented. */
export type AiCallStatus =
  | 'ok'
  | 'invalid_output'
  | 'refused'
  | 'truncated'
  | 'timeout'
  | 'rate_limited'
  | 'error'
  | 'budget'

/** Everything about one call, so that a person can see what the bot knew, said and decided. */
export interface AiCallRecord {
  readonly purpose: AiCallPurpose
  readonly model: string
  readonly status: AiCallStatus
  readonly system: string
  readonly prompt: string
  readonly responseText: string | null
  /** The validated answer, or `null` when there is none. */
  readonly parsed: unknown
  readonly error: string | null
  readonly usage: LanguageModelUsage | null
  readonly startedAt: number
  readonly latencyMs: number
  readonly memoryBefore: string
  readonly memoryAfter: string
}

/** One thing the bot did or tried in the game, and why. */
export interface BotActionRecord {
  readonly at: number
  /** `launch_rig`, `start_job`, `build`, `upgrade`, `trade`, `deliver`, `scan`, `chat`, ... */
  readonly kind: string
  /** `skipped` is an action the bot left out on purpose (`mistake_permille`). */
  readonly outcome: 'ok' | 'refused' | 'skipped' | 'error'
  /** The error code of a refusal. */
  readonly code: string | null
  /** The rule or the part of the strategy behind it, in a few words. */
  readonly reason: string
  readonly detail: Readonly<Record<string, unknown>>
}

/** Where a session writes what it does. Records are kept in the order they are made. */
export interface BotSessionRecorder {
  action(record: BotActionRecord): Promise<void>
  aiCall(record: AiCallRecord): Promise<void>
}

/** The clock of a session, and its waits. */
export interface SessionTimer {
  /** The current time, in epoch milliseconds. */
  now(): number
  /**
   * Waits until an instant.
   *
   * @returns `false` when the process is stopping: the session then ends without another act.
   */
  sleepUntil(at: number): Promise<boolean>
}

/** A source of random numbers in [0, 1). */
export type Random01 = () => number

/** Asks for one call of the daily budget (`ai.max_calls_per_day`), and takes it. */
export type TakeAiCall = () => Promise<boolean>

/** Who a bot plays in the world of the game, written once by the model. */
export interface BotCharacter {
  /** How it is and how it talks. */
  readonly personality: string
  /** Where it comes from and how it got its station. */
  readonly backstory: string
}

/** What a bot carries from one session to the next. */
export interface BotState {
  /** `null` until the model has written it, at the start of the bot's first session. */
  readonly character: BotCharacter | null
  /** The memory text that its strategy and chat calls share. */
  readonly memory: string
  /** Its last valid strategy as stored, checked again by the behaviour; `null` for a new bot. */
  readonly strategy: unknown
  /** Id of the last chat message it has read, or `null`. */
  readonly lastChatMessageId: number | null
}
