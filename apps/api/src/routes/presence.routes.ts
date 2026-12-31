import { apiRoutes } from '@beltwork/contracts'
import type { FastifyInstance } from 'fastify'
import { registerContractRoute } from '../http/contract-route.js'
import { requireSession } from '../http/session.js'
import type { AppServices } from '../types/api.js'

/** The authentication step records the player's connection and activity, which is all it does. */
export function registerPresenceRoutes(app: FastifyInstance, services: AppServices): void {
  registerContractRoute(app, apiRoutes.presence.record, () => ({}), requireSession(services))
}
