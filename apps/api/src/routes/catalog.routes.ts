import { apiRoutes } from '@beltwork/contracts'
import type { FastifyInstance } from 'fastify'
import { entityTagOf, ifNoneMatchMatches } from '../http/entity-tag.js'
import { registerContractRoute } from '../http/contract-route.js'
import { toCatalogResponse } from '../services/catalog.service.js'
import type { AppServices } from '../types/api.js'

const routes = apiRoutes.catalog

/**
 * A cache may store the body but must revalidate it, so a deploy that changes the game config
 * reaches clients on their next request.
 */
export const CATALOG_CACHE_CONTROL = 'no-cache'

/**
 * The catalog never changes while the process runs, so the body and its entity tag are computed
 * once.
 */
export function registerCatalogRoutes(
  app: FastifyInstance,
  services: Pick<AppServices, 'catalog'>,
): void {
  const body = toCatalogResponse(services.catalog)
  // Fastify serializes a returned object with `JSON.stringify`, so these are the bytes it sends.
  const entityTag = entityTagOf(JSON.stringify(body))

  registerContractRoute(app, routes.getCatalog, (request, reply) => {
    reply.header('etag', entityTag).header('cache-control', CATALOG_CACHE_CONTROL)
    if (ifNoneMatchMatches(request.headers['if-none-match'], entityTag)) {
      return reply.code(304).send()
    }

    return body
  })
}
