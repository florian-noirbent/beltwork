import type {
  BotSessionInput,
  BotSessionResult,
  LanguageModel,
  Random01,
  TakeAiCall,
} from '@beltwork/bots'
import type { BotProfileConfig, BotsConfig } from '@beltwork/game-config'
import type { FastifyInstance } from 'fastify'
import type { BotMetrics } from '../observability/bot-metrics.js'
import type { AppServices } from '../types/api.js'
import { signInBot } from './bot-accounts.js'
import { createBotRecorder } from './bot-recorder.js'
import { finishSession, saveBotState, type DueBot } from './bot-store.js'
import { botRemoteAddress, createInjectedGameApi } from './game-api.js'
import { createSessionTimer } from './session-timer.js'

/** What the bots process works with. */
export type BotsDeps = {
  readonly services: AppServices
  /** The API's server, which need not listen: the bots' requests are injected into it. */
  readonly app: Pick<FastifyInstance, 'inject'>
  readonly config: BotsConfig
  readonly metrics: BotMetrics
  /** `null` when no model is configured. */
  readonly model: LanguageModel | null
  readonly takeAiCall: TakeAiCall
  /** `runBotSession` of `@beltwork/bots`, or a stand-in in tests. */
  readonly runSession: (input: BotSessionInput) => Promise<BotSessionResult>
  readonly random: Random01
}

/** A session that has its row in `bot_sessions`. */
export type StartedSession = {
  readonly id: string
  readonly bot: DueBot
  readonly profile: BotProfileConfig
  readonly startedAt: Date
  readonly plannedEndAt: Date
}

/** Longest error text kept in `bot_sessions.error`. */
const MAX_ERROR_LENGTH = 1000

/**
 * Plays one started session to its end and stores the outcome: signs the bot in, runs the
 * behaviour with the ports of this process, and writes the bot's state and the session's status.
 *
 * It never throws. An error of the behaviour ends the session as `failed`, and the state is then
 * the last one that the behaviour saved. When the outcome cannot be stored, the row stays
 * `running` until `interruptAbandonedSessions` marks it.
 *
 * @param deps What the bots process works with.
 * @param session The session.
 * @param stop Aborts when the session must end early.
 */
export async function playSession(
  deps: BotsDeps,
  session: StartedSession,
  stop: AbortSignal,
): Promise<void> {
  const { services, metrics } = deps
  const { bot, profile } = session
  const fields = { sessionId: session.id, playerId: bot.playerId, profileId: profile.id }

  /** A state that cannot be stored must not end the session: it is stored again at the end. */
  const saveState = async (state: BotSessionResult['state']) => {
    try {
      await saveBotState(services.db, bot.playerId, state)
    } catch (error) {
      services.logger.error({ err: error, ...fields }, 'bot_state_not_saved')
    }
  }

  metrics.sessionsRunning.set({}, (metrics.sessionsRunning.get({}) ?? 0) + 1)
  services.logger.info(
    { ...fields, plannedEndAt: session.plannedEndAt.toISOString() },
    'bot_session_started',
  )
  let status: 'completed' | 'interrupted' | 'failed'
  let failure: string | null = null
  try {
    const cookie = await signInBot(services, bot.playerId, session.plannedEndAt)
    const result = await deps.runSession({
      profile,
      displayName: bot.displayName,
      catalog: services.catalog,
      state: bot.state,
      chats: bot.chats,
      endsAt: session.plannedEndAt.getTime(),
      api: createInjectedGameApi({
        app: deps.app,
        cookie,
        remoteAddress: botRemoteAddress(bot.playerId),
      }),
      model: deps.model,
      takeAiCall: deps.takeAiCall,
      recorder: createBotRecorder(services, metrics, { id: session.id, playerId: bot.playerId }),
      timer: createSessionTimer(services.clock, stop),
      random: deps.random,
      saveState,
    })
    await saveState(result.state)
    status = result.end
  } catch (error) {
    status = 'failed'
    failure = (error instanceof Error ? error.message : String(error)).slice(0, MAX_ERROR_LENGTH)
    services.logger.error({ err: error, ...fields }, 'bot_session_error')
  }

  const endedAt = services.clock.now()
  const durationSeconds = Math.max(0, endedAt.getTime() - session.startedAt.getTime()) / 1000
  metrics.sessionsRunning.set({}, (metrics.sessionsRunning.get({}) ?? 1) - 1)
  metrics.sessionsFinished.inc({ status })
  metrics.sessionDuration.observe({ status }, durationSeconds)
  services.logger.info({ ...fields, status, durationSeconds }, 'bot_session_finished')
  try {
    await finishSession(services.db, session.id, { status, at: endedAt, error: failure })
  } catch (error) {
    services.logger.error({ err: error, ...fields }, 'bot_session_not_stored')
  }
}
