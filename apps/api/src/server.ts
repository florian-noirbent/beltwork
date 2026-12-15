import Fastify from 'fastify'
import { createAppServices } from './app-services.js'
import { env } from './config.js'
import type { BuildServerOptions } from './types/api.js'
import { answerClientError, registerErrorHandler, sendErrorResponse } from './http/error-handler.js'
import { httpServerOptions, registerHttpPlugins } from './http/plugins.js'
import { registerApiRoutes } from './routes/index.js'
import { logSerializers } from './utils/log-serializers.js'

/**
 * Creates and configures the Fastify API instance and its services.
 *
 * @param options The game config, and optional dependency overrides used by tests.
 * @returns Configured Fastify server instance and the services it uses.
 */
export function buildServerWithServices(options: BuildServerOptions) {
  const app = Fastify({
    logger: { serializers: logSerializers },
    frameworkErrors: sendErrorResponse,
    clientErrorHandler: answerClientError,
    ...httpServerOptions(env),
  })
  const services = createAppServices(options, app.log)

  registerErrorHandler(app)
  registerHttpPlugins(app, services.env)

  registerApiRoutes(app, services)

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
