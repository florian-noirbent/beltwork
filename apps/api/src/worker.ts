import { pino } from 'pino'
import { createAppServices } from './app-services.js'
import { env } from './config.js'
import { handlePoolErrors, pool } from './db/client.js'
import { startMetricsServer } from './observability/metrics-server.js'
import { exitOnShutdownSignal, loadGameConfigOrExit } from './process-lifecycle.js'
import { startDomainEventsAgent } from './services/domain-events-agent.service.js'
import { logSerializers } from './utils/log-serializers.js'

/**
 * Runs the domain event agent alone, with no HTTP server but the optional metrics server. Any
 * number of workers may run beside the API. It refuses to start with `TEST_CLOCK_ENABLED`.
 */
async function start() {
  if (env.TEST_CLOCK_ENABLED) {
    // The API that the test clock route moves runs the agent itself. A worker would keep its own
    // clock, without the offset.
    process.stderr.write(
      'Worker start aborted. TEST_CLOCK_ENABLED is on: the API runs the domain event agent with the test clock, and a worker would not see its offset.\n',
    )
    process.exit(1)
  }
  const gameConfig = await loadGameConfigOrExit('Worker', env.GAME_CONFIG_DIR)

  // Like the API's logger, so failed queries are logged without their parameters.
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

void start()
