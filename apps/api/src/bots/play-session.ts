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

export type BotsDeps = {
  readonly services: AppServices
  /** It need not listen. */
  readonly app: Pick<FastifyInstance, 'inject'>
  readonly config: BotsConfig
  readonly metrics: BotMetrics
  /** `null` when no model is configured. */
  readonly model: LanguageModel | null
  readonly takeAiCall: TakeAiCall
  readonly runSession: (input: BotSessionInput) => Promise<BotSessionResult>
  readonly random: Random01
}

type StartedSession = {
  readonly id: string
  readonly bot: DueBot
  readonly profile: BotProfileConfig
  readonly startedAt: Date
  readonly plannedEndAt: Date
}

const MAX_ERROR_LENGTH = 1000

/**
 * Plays one started session and stores the outcome. It never throws. When the outcome cannot be
 * stored, the row stays `running` until `interruptAbandonedSessions` marks it.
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
