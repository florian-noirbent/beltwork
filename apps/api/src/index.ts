import { env } from './config.js'
import { handlePoolErrors, pool } from './db/client.js'
import { exitOnShutdownSignal, loadGameConfigOrExit } from './process-lifecycle.js'
import { startDomainEventsAgent } from './services/domain-events-agent.service.js'
import { buildServerWithServices } from './server.js'

/**
 * Boots the API server process: loads the game config, starts the domain event agent when
 * `RUN_WORKER_IN_PROCESS` is on, then listens on the configured port. With `TEST_CLOCK_ENABLED`
 * on it logs `test_clock_enabled` at boot, since `POST /v1/test/clock/advance` then moves its
 * clock. With `CHAT_MODERATION_ENABLED` on but no API key it logs `chat_moderation_key_missing`: the
 * game runs, but no message can be posted to the world chat.
 *
 * An invalid game config stops the process before it listens, with every issue printed to
 * standard error. A database connection lost outside a query is logged and counted, and does not
 * stop the process (`handlePoolErrors`). On SIGTERM or SIGINT the server stops accepting connections and finishes the
 * requests in progress, the agent (if any) finishes the event in progress, and the database pool
 * closes before the process exits.
 *
 * @returns Resolves when the server starts listening.
 */
async function start() {
  const gameConfig = await loadGameConfigOrExit('API', env.GAME_CONFIG_DIR)

  const { app: server, services } = buildServerWithServices(gameConfig)
  handlePoolErrors(pool, server.log, () => services.metrics.dbPoolClientErrors.inc({}))
  if (services.testClock !== null) {
    server.log.warn('test_clock_enabled')
  }
  if (env.CHAT_MODERATION_ENABLED && env.CHAT_MODERATION_API_KEY === undefined) {
    server.log.error('chat_moderation_key_missing')
  }
  if (env.RUN_WORKER_IN_PROCESS) {
    const stopDomainEventsAgent = startDomainEventsAgent(services)
    server.addHook('onClose', () => stopDomainEventsAgent())
  } else {
    server.log.info('domain_events_agent_not_in_process')
  }

  exitOnShutdownSignal(server.log, async () => {
    await server.close()
    await pool.end()
  })

  try {
    await server.listen({
      port: env.PORT,
      host: '0.0.0.0',
    })
  } catch (error) {
    server.log.error(error)
    process.exit(1)
  }
}

/**
 * Starts the API runtime on module load.
 */
void start()
