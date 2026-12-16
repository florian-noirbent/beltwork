import { pino } from 'pino'
import { createAppServices } from './app-services.js'
import { env } from './config.js'
import { handlePoolErrors, pool } from './db/client.js'
import { startMetricsServer } from './observability/metrics-server.js'
import { exitOnShutdownSignal, loadGameConfigOrExit } from './process-lifecycle.js'
import { startDomainEventsAgent } from './services/domain-events-agent.service.js'
import { logSerializers } from './utils/log-serializers.js'

/**
 * Boots the worker process: loads the game config, then runs the domain event agent alone, with
 * no HTTP server. Any number of workers may run beside the API and each other: an event runs
 * once, whichever agent claims it first (`processDueDomainEventById`).
 *
 * It validates the same environment as the API (`config.ts`), and refuses to start when
 * `TEST_CLOCK_ENABLED` is on (roadmap item `P8-04`). An invalid game config stops it
 * before the agent starts, with every issue printed to standard error. A database connection lost
 * outside a query is logged and counted, and does not stop it (`handlePoolErrors`). When
 * `WORKER_METRICS_PORT` is set it serves its own metrics there (`startMetricsServer`), behind
 * `METRICS_TOKEN` like the API's. On SIGTERM or SIGINT the metrics server closes, the agent
 * finishes the event in progress and the database pool closes before the process exits.
 */
async function start() {
  if (env.TEST_CLOCK_ENABLED) {
    // The API that the test clock route moves runs the agent itself; a worker would keep its own
    // clock, without the offset, and run the events at other times than the API.
    process.stderr.write(
      'Worker start aborted. TEST_CLOCK_ENABLED is on: the API runs the domain event agent with the test clock, and a worker would not see its offset.\n',
    )
    process.exit(1)
  }
  const gameConfig = await loadGameConfigOrExit('Worker', env.GAME_CONFIG_DIR)

  // The same serializers as the API's Fastify logger, so failed queries are logged without their
  // parameters here too.
  const logger = pino({ serializers: logSerializers })
  const services = createAppServices(gameConfig, logger)
  handlePoolErrors(pool, logger, () => services.metrics.dbPoolClientErrors.inc({}))

  const metricsServer =
    env.WORKER_METRICS_PORT === undefined
      ? null
      : await startMetricsServer({
          registry: services.metrics.registry,
          port: env.WORKER_METRICS_PORT,
          token: env.METRICS_TOKEN,
          logger,
        })
  const stopDomainEventsAgent = startDomainEventsAgent(services, { keepProcessAlive: true })

  exitOnShutdownSignal(logger, async () => {
    await metricsServer?.close()
    await stopDomainEventsAgent()
    await pool.end()
  })
}

/**
 * Starts the worker on module load.
 */
void start()
