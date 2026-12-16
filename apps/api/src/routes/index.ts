import type { FastifyInstance } from 'fastify'
import type { AppServices } from '../types/api.js'
import { registerAuthRoutes } from './auth.routes.js'
import { registerCatalogRoutes } from './catalog.routes.js'
import { registerContractRoutes } from './contract.routes.js'
import { registerHealthRoutes } from './health.routes.js'
import { registerHubRoutes } from './hub.routes.js'
import { registerJournalRoutes } from './journal.routes.js'
import { registerLeaderboardRoutes } from './leaderboard.routes.js'
import { registerMapRoutes } from './map.routes.js'
import { registerMiningRoutes } from './mining.routes.js'
import { registerObjectiveRoutes } from './objectives.routes.js'
import { registerProductionRoutes } from './production.routes.js'
import { registerStationRoutes } from './station.routes.js'
import { registerTradeRoutes } from './trade.routes.js'
import { registerWalletRoutes } from './wallet.routes.js'

/**
 * Registers every API route. Each handler is registered at the method and path of its contract
 * in `apiRoutes` (`@beltwork/contracts`), through `registerContractRoute`.
 *
 * @param app Fastify instance.
 * @param services Services the handlers use.
 */
export function registerApiRoutes(app: FastifyInstance, services: AppServices): void {
  registerHealthRoutes(app, services)
  registerAuthRoutes(app, services)
  registerStationRoutes(app, services)
  registerProductionRoutes(app, services)
  registerJournalRoutes(app, services)
  registerMapRoutes(app, services)
  registerMiningRoutes(app, services)
  registerCatalogRoutes(app, services)
  registerWalletRoutes(app, services)
  registerHubRoutes(app, services)
  registerTradeRoutes(app, services)
  registerContractRoutes(app, services)
  registerLeaderboardRoutes(app, services)
  registerObjectiveRoutes(app, services)
}
