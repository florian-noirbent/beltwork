import type { BotSessionRecorder } from '@beltwork/bots'
import type { BotMetrics } from '../observability/bot-metrics.js'
import type { AppServices } from '../types/api.js'
import { insertBotAction, insertBotAiCall } from './bot-store.js'
import { withoutNullCharacters } from './storable-text.js'

/**
 * Records what a session does in `bot_actions` and `bot_ai_calls`, and counts it in the metrics.
 * A failed insert is logged and never reaches the session: a bot plays on without its records. A
 * failed call to the model is logged without its prompt or answer, which hold what players wrote.
 *
 * @param services Database and logger.
 * @param metrics Metrics of the bots.
 * @param session The session, and the bot that plays it.
 * @returns The recorder.
 */
export function createBotRecorder(
  services: Pick<AppServices, 'db' | 'logger'>,
  metrics: BotMetrics,
  session: { readonly id: string; readonly playerId: string },
): BotSessionRecorder {
  async function write(table: string, insert: () => Promise<void>): Promise<void> {
    try {
      await insert()
    } catch (error) {
      services.logger.error({ err: error, sessionId: session.id, table }, 'bot_record_failed')
    }
  }

  return {
    async action(record) {
      metrics.actions.inc({ kind: record.kind, outcome: record.outcome })
      await write('bot_actions', () =>
        insertBotAction(services.db, {
          sessionId: session.id,
          at: new Date(record.at),
          kind: record.kind,
          outcome: record.outcome,
          code: record.code,
          reason: withoutNullCharacters(record.reason),
          detail: withoutNullCharacters(record.detail),
        }),
      )
    },

    async aiCall(record) {
      const { purpose, model, status, usage } = record
      metrics.aiCalls.inc({ purpose, model, status })
      if (status !== 'budget') {
        metrics.aiLatency.observe({ purpose, model }, record.latencyMs / 1000)
      }
      metrics.aiTokens.inc({ model, kind: 'input' }, usage?.inputTokens ?? 0)
      metrics.aiTokens.inc({ model, kind: 'cached_input' }, usage?.cachedInputTokens ?? 0)
      metrics.aiTokens.inc({ model, kind: 'output' }, usage?.outputTokens ?? 0)
      if (status !== 'ok' && status !== 'budget') {
        services.logger.warn(
          {
            playerId: session.playerId,
            sessionId: session.id,
            purpose,
            model,
            status,
            latencyMs: record.latencyMs,
          },
          'bot_ai_call_failed',
        )
      }
      await write('bot_ai_calls', () =>
        insertBotAiCall(services.db, {
          sessionId: session.id,
          purpose,
          model,
          status,
          systemPrompt: withoutNullCharacters(record.system),
          prompt: withoutNullCharacters(record.prompt),
          responseText: withoutNullCharacters(record.responseText),
          parsed: withoutNullCharacters(record.parsed ?? null),
          error: withoutNullCharacters(record.error),
          inputTokens: usage?.inputTokens ?? null,
          cachedInputTokens: usage?.cachedInputTokens ?? null,
          outputTokens: usage?.outputTokens ?? null,
          startedAt: new Date(record.startedAt),
          latencyMs: Math.round(record.latencyMs),
          memoryBefore: withoutNullCharacters(record.memoryBefore),
          memoryAfter: withoutNullCharacters(record.memoryAfter),
        }),
      )
    },
  }
}
