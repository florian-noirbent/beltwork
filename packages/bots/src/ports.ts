import type { RouteContract, RouteResponses } from '@beltwork/contracts'
import type { z } from 'zod'

/**
 * What a bot session needs from the process that runs it, so that it plays the same through the
 * live API, a test server or a fake.
 */

/** Before validation. */
type RequestInput<
  Route extends RouteContract,
  Input extends 'params' | 'query' | 'body',
> = Route extends { readonly [Key in Input]: infer Schema extends z.ZodType }
  ? { readonly [Key in Input]: z.input<Schema> }
  : unknown

/** Only the inputs that the contract declares. */
export type GameRequest<Route extends RouteContract> = RequestInput<Route, 'params'> &
  RequestInput<Route, 'query'> &
  RequestInput<Route, 'body'>

export type GameReply<Route extends RouteContract> = {
  [Status in keyof RouteResponses<Route> & number]: {
    readonly status: Status
    readonly body: RouteResponses<Route>[Status]
  }
}[keyof RouteResponses<Route> & number]

/**
 * The public HTTP API, signed in as the bot. A bot has no other way to act, so every rule, lock and
 * limit of a player applies to it.
 */
export interface GameApi {
  /** The implementation adds the session and, on an idempotent route, a fresh key. */
  request<Route extends RouteContract>(
    route: Route,
    inputs: GameRequest<Route>,
  ): Promise<GameReply<Route>>
}

export type AiCallPurpose = 'character' | 'strategy' | 'chat'

export interface LanguageModelRequest {
  readonly purpose: AiCallPurpose
  /** The part that is the same for many calls. */
  readonly system: string
  readonly prompt: string
  /** For the providers that can enforce a JSON Schema. */
  readonly schema: Readonly<Record<string, unknown>>
}

/** `null` where the provider reports none. */
export interface LanguageModelUsage {
  readonly inputTokens: number | null
  readonly cachedInputTokens: number | null
  readonly outputTokens: number | null
}

/** `text` is not validated. */
export type LanguageModelResult =
  | { readonly kind: 'answer'; readonly text: string; readonly usage: LanguageModelUsage }
  | {
      readonly kind: 'failure'
      readonly reason: 'refused' | 'truncated' | 'timeout' | 'rate_limited' | 'error'
      readonly message: string
      readonly usage: LanguageModelUsage | null
    }

/** It never throws: it answers a failure. */
export interface LanguageModel {
  /** Provider and model, such as `anthropic/claude-haiku-5-5`. */
  readonly name: string
  complete(request: LanguageModelRequest): Promise<LanguageModelResult>
}

/** `budget` is a call that the daily limit prevented. */
export type AiCallStatus =
  | 'ok'
  | 'invalid_output'
  | 'refused'
  | 'truncated'
  | 'timeout'
  | 'rate_limited'
  | 'error'
  | 'budget'

/** Lets a person see what the bot knew, said and decided. */
export interface AiCallRecord {
  readonly purpose: AiCallPurpose
  readonly model: string
  readonly status: AiCallStatus
  readonly system: string
  readonly prompt: string
  readonly responseText: string | null
  /** `null` when there is no valid answer. */
  readonly parsed: unknown
  readonly error: string | null
  readonly usage: LanguageModelUsage | null
  readonly startedAt: number
  readonly latencyMs: number
  readonly memoryBefore: string
  readonly memoryAfter: string
}

export interface BotActionRecord {
  readonly at: number
  readonly kind: string
  /** `skipped` is an action left out on purpose (`mistake_permille`). */
  readonly outcome: 'ok' | 'refused' | 'skipped' | 'error'
  /** The error code of a refusal. */
  readonly code: string | null
  readonly reason: string
  readonly detail: Readonly<Record<string, unknown>>
}

export interface BotSessionRecorder {
  action(record: BotActionRecord): Promise<void>
  aiCall(record: AiCallRecord): Promise<void>
}

export interface SessionTimer {
  /** In epoch milliseconds. */
  now(): number
  sleepUntil(at: number): Promise<boolean>
}

/** In [0, 1). */
export type Random01 = () => number

/** Takes one call of the daily budget (`ai.max_calls_per_day`). */
export type TakeAiCall = () => Promise<boolean>

export interface BotCharacter {
  /** How it plays and writes, for the chat prompt. */
  readonly personality: string
}

export interface BotState {
  /** `null` until the model has written it. */
  readonly character: BotCharacter | null
  readonly memory: string
  /** As stored, so it is checked again. `null` for a new bot. */
  readonly strategy: unknown
  readonly lastChatMessageId: number | null
}
