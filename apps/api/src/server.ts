import Fastify from 'fastify'
import cors from '@fastify/cors'
import { env } from './config.js'
import { db, checkDatabaseConnection } from './db/client.js'
import type { AppLogger, AppServices, BuildServerOptions } from './types/api.js'
import { createDefaultVerifyGoogleIdToken } from './utils/google.js'
import { registerHealthRoutes } from './routes/health.routes.js'
import { registerAuthRoutes } from './routes/auth.routes.js'
import { registerStationRoutes } from './routes/station.routes.js'
import { registerMapRoutes } from './routes/map.routes.js'
import { registerMiningRoutes } from './routes/mining.routes.js'
import { registerJournalRoutes } from './routes/journal.routes.js'
import { buildGameDomainEventHandlerRegistry } from './services/domain-events/game-domain-event-registry.js'

/**
 * Builds the service container shared by routes and the domain events agent.
 *
 * @param options The game config, and optional dependency overrides used by tests.
 * @param logger Logger for services; the server passes its own Fastify logger.
 * @returns Service container.
 */
function createAppServices(options: BuildServerOptions, logger: AppLogger): AppServices {
  return {
    db,
    logger,
    env,
    checkReadiness: options.checkReadiness ?? checkDatabaseConnection,
    verifyGoogleIdToken: options.verifyGoogleIdToken ?? createDefaultVerifyGoogleIdToken(env),
    catalog: options.catalog,
    miningDockRig: options.miningDockRig,
    domainEventHandlers: buildGameDomainEventHandlerRegistry(),
  }
}

/**
 * Creates and configures the Fastify API instance and its services.
 *
 * @param options The game config, and optional dependency overrides used by tests.
 * @returns Configured Fastify server instance and the services it uses.
 */
export function buildServerWithServices(options: BuildServerOptions) {
  const app = Fastify({
    logger: true,
  })
  const services = createAppServices(options, app.log)

  void app.register(cors, {
    origin: true,
    credentials: true,
    methods: ['GET', 'HEAD', 'POST', 'PATCH', 'PUT', 'DELETE', 'OPTIONS'],
  })

  registerHealthRoutes(app, services)
  registerAuthRoutes(app, services)
  registerStationRoutes(app, services)
  registerJournalRoutes(app, services)
  registerMapRoutes(app, services)
  registerMiningRoutes(app, services)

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
