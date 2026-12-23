import type { MetricsRegistry } from './metrics-registry.js'

/** Upper bounds, in seconds, of the length of a bot session: from one minute to two hours. */
export const BOT_SESSION_BUCKETS_SECONDS = [60, 300, 600, 1200, 1800, 2700, 3600, 7200]

/** Upper bounds, in seconds, of the time a language model takes to answer. */
export const BOT_AI_LATENCY_BUCKETS_SECONDS = [0.5, 1, 2.5, 5, 10, 20, 30, 60, 120]

/**
 * Adds the metrics of the bot players to the registry of the bots process, the only process that
 * has them: the API must not tell that there are bots. The population gauges appear once this
 * process leads (`leader-lock.ts`) and has read the population.
 *
 * `docs/architecture.md`, section 4.14, lists every metric.
 *
 * @param registry Registry of the process.
 * @returns The metrics.
 */
export function createBotMetrics(registry: MetricsRegistry) {
  return {
    activeBots: registry.gauge('beltwork_bots_active', 'Active bot players, by profile.', [
      'profile',
    ]),
    populationTarget: registry.gauge(
      'beltwork_bots_population',
      'What the population loop last read: real_daily_active, the real players of the last 24 hours, and target_bots, the active bots needed.',
      ['kind'],
    ),
    created: registry.counter('beltwork_bots_created_total', 'Bot players created, by profile.', [
      'profile',
    ]),
    retired: registry.counter('beltwork_bots_retired_total', 'Bot players retired, by reason.', [
      'reason',
    ]),
    sessionsRunning: registry.gauge(
      'beltwork_bot_sessions_running',
      'Bot sessions in progress in this process.',
    ),
    sessionsFinished: registry.counter(
      'beltwork_bot_sessions_finished_total',
      'Bot sessions ended, by status: completed, interrupted or failed.',
      ['status'],
    ),
    sessionDuration: registry.histogram(
      'beltwork_bot_session_duration_seconds',
      'Length of the bot sessions, by status.',
      ['status'],
      BOT_SESSION_BUCKETS_SECONDS,
    ),
    actions: registry.counter(
      'beltwork_bot_actions_total',
      'What the bots did or tried in the game, by kind and outcome.',
      ['kind', 'outcome'],
    ),
    aiCalls: registry.counter(
      'beltwork_bot_ai_calls_total',
      'Calls to the language model, by purpose, model and status. A status of budget is a call that the daily limit prevented.',
      ['purpose', 'model', 'status'],
    ),
    aiTokens: registry.counter(
      'beltwork_bot_ai_tokens_total',
      'Tokens of the calls to the language model, as its provider reports them, by model and kind.',
      ['model', 'kind'],
    ),
    aiLatency: registry.histogram(
      'beltwork_bot_ai_call_duration_seconds',
      'Time the language model took to answer, by purpose and model.',
      ['purpose', 'model'],
      BOT_AI_LATENCY_BUCKETS_SECONDS,
    ),
  }
}

/** The metrics of the bot players (`createBotMetrics`). */
export type BotMetrics = ReturnType<typeof createBotMetrics>
