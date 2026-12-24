import { apiRoutes, type NotReadyReason } from '@beltwork/contracts'
import type { FastifyInstance } from 'fastify'
import { NotReadyError } from '../db/readiness.js'
import { registerContractRoute } from '../http/contract-route.js'
import { isAuthorizedScrape } from '../observability/metrics-auth.js'
import { PROMETHEUS_CONTENT_TYPE } from '../observability/metrics-registry.js'
import type { AppServices } from '../types/api.js'

const routes = apiRoutes.health

export function registerHealthRoutes(app: FastifyInstance, services: AppServices): void {
  registerContractRoute(app, routes.ready, async (request, reply) => {
    try {
      await services.checkReadiness()
      return { status: 'ready' }
    } catch (error) {
      const reason: NotReadyReason = error instanceof NotReadyError ? error.reason : 'check_failed'
      if (reason === 'migrations_pending') {
        request.log.warn({ reason, err: error }, 'readiness_check_failed')
      } else {
        request.log.error({ reason, err: error }, 'readiness_check_failed')
      }
      return reply.code(503).send({ status: 'not_ready', reason })
    }
  })

  registerContractRoute(app, routes.live, () => ({ status: 'ok' }))

  registerContractRoute(
    app,
    routes.metrics,
    async (_request, reply) => {
      const body = await services.metrics.registry.render()
      void reply.type(PROMETHEUS_CONTENT_TYPE)
      return body
    },
    {
      authenticate: (request) =>
        Promise.resolve(
          isAuthorizedScrape(request.headers.authorization, services.env.METRICS_TOKEN)
            ? true
            : null,
        ),
    },
  )
}
