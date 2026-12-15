import { pino } from 'pino'
import { createAppServices } from './app-services.js'
import { env } from './config.js'
import { pool } from './db/client.js'
import { exitOnShutdownSignal, loadGameConfigOrExit } from './process-lifecycle.js'
import { startDomainEventsAgent } from './services/domain-events-agent.service.js'
import { logSerializers } from './utils/log-serializers.js'

/**
 * Boots the worker process: loads the game config, then runs the domain event agent alone, with
 * no HTTP server. Any number of workers may run beside the API and each other: an event runs
 * once, whichever agent claims it first (`processDueDomainEventById`).
 *
 * It validates the same environment as the API (`config.ts`). An invalid game config stops it
 * before the agent starts, with every issue printed to standard error. On SIGTERM or SIGINT the
 * agent finishes the event in progress and the database pool closes before the process exits.
 */
async function start() {
  const gameConfig = await loadGameConfigOrExit('Worker', env.GAME_CONFIG_DIR)

  // The same serializers as the API's Fastify logger, so failed queries are logged without their
  // parameters here too.
  const logger = pino({ serializers: logSerializers })
  const services = createAppServices(gameConfig, logger)
  const stopDomainEventsAgent = startDomainEventsAgent(services, { keepProcessAlive: true })

  exitOnShutdownSignal(logger, async () => {
    await stopDomainEventsAgent()
    await pool.end()
  })
}

/**
 * Starts the worker on module load.
 */
void start()
