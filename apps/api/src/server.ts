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
 * The API's metrics also read the event backlog and the ledger from the database on each scrape.
 * The bots process turns that off, so the shared world is reported once.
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
  // Open streams would hold `server.close` until their browsers leave: end them first.
  app.addHook('preClose', () => services.liveUpdateStreams.close())

  return {
    app,
    services,
  }
}

export function buildServer(options: BuildServerOptions) {
  const { app } = buildServerWithServices(options)
  return app
}
