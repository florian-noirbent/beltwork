import Fastify from 'fastify'
import { createAppServices } from './app-services.js'
import { env } from './config.js'
import type { BuildServerOptions } from './types/api.js'
import { answerClientError, registerErrorHandler, sendErrorResponse } from './http/error-handler.js'
import { httpServerOptions, registerHttpPlugins } from './http/plugins.js'
import {
  observedFrameworkErrors,
  registerRequestObservability,
  requestIdOptions,
} from './http/request-observability.js'
import { addDomainEventBacklogCollector, addLedgerCollector } from './observability/app-metrics.js'
import { registerApiRoutes } from './routes/index.js'
import { readDomainEventBacklog } from './services/domain-events.service.js'
import { readMoneySupplyReport } from './services/money-supply.service.js'
import { logSerializers } from './utils/log-serializers.js'

/**
 * Creates and configures the Fastify API instance and its services.
 *
 * Every request gets an id (`requestIdOf`), logged as `reqId` and sent back as `X-Request-Id`, and
 * is counted in the HTTP metrics, also one Fastify refuses before routing
 * (`observedFrameworkErrors`). The API's metrics also read the domain event backlog
 * (`addDomainEventBacklogCollector`) and the ledger's money supply (`addLedgerCollector`) from the
 * database on each scrape; those of the worker and of the bots process, which builds a server that
 * does not listen (`bots.ts`), do not, so the shared world is reported once.
 *
 * @param options The game config, and optional dependency overrides used by tests.
 * @returns Configured Fastify server instance and the services it uses.
 */
export function buildServerWithServices(options: BuildServerOptions) {
  const app = Fastify({
    logger: { serializers: logSerializers },
    frameworkErrors: observedFrameworkErrors(() => services.metrics, sendErrorResponse),
    clientErrorHandler: answerClientError,
    ...requestIdOptions(),
    ...httpServerOptions(env),
  })
  const services = createAppServices(options, app.log)
  if (options.reportsWorldMetrics ?? true) {
    addDomainEventBacklogCollector(services.metrics, () => readDomainEventBacklog(services))
    addLedgerCollector(services.metrics, () => readMoneySupplyReport(services))
  }

  registerErrorHandler(app)
  registerRequestObservability(app, services.metrics)
  registerHttpPlugins(app, services.env)

  registerApiRoutes(app, services)
  // Open streams would hold `server.close()` until their browsers leave: end them first.
  app.addHook('preClose', () => services.liveUpdateStreams.close())

  return {
    app,
    services,
  }
}

/**
 * Creates the Fastify API instance, without exposing its services.
 *
 * @param options The game config, and optional dependency overrides used by tests.
 * @returns Configured Fastify server instance.
 */
export function buildServer(options: BuildServerOptions) {
  const { app } = buildServerWithServices(options)
  return app
}
