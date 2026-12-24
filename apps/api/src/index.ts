import { env } from './config.js'
import { handlePoolErrors, pool } from './db/client.js'
import { exitOnShutdownSignal, loadGameConfigOrExit } from './process-lifecycle.js'
import { startDomainEventsAgent } from './services/domain-events-agent.service.js'
import { buildServerWithServices } from './server.js'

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

void start()
