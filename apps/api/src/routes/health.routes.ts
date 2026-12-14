import { apiRoutes } from '@beltwork/contracts'
import type { FastifyInstance } from 'fastify'
import { registerContractRoute } from '../http/contract-route.js'
import type { AppServices } from '../types/api.js'

const routes = apiRoutes.health

export function registerHealthRoutes(app: FastifyInstance, services: AppServices): void {
  registerContractRoute(app, routes.ready, async (_request, reply) => {
    try {
      await services.checkReadiness()
      return { status: 'ready' }
    } catch (error) {
      app.log.error({ error }, 'readiness check failed')
      return reply.code(503).send({ status: 'not_ready' })
    }
  })

  registerContractRoute(app, routes.live, () => ({ status: 'ok' }))
}
