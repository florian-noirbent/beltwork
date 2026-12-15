import { apiRoutes } from '@beltwork/contracts'
import type { FastifyInstance } from 'fastify'
import { entityTagOf, ifNoneMatchMatches } from '../http/entity-tag.js'
import { registerContractRoute } from '../http/contract-route.js'
import { toCatalogResponse } from '../services/catalog.service.js'
import type { AppServices } from '../types/api.js'

const routes = apiRoutes.catalog

/**
 * `Cache-Control` of the catalog: a cache may store the body, but must revalidate it with the
 * API (a conditional request with the stored `ETag`) before each use. A deploy that changes the
 * game config therefore reaches clients on their next request, at the cost of one `304` round
 * trip when nothing changed.
 */
export const CATALOG_CACHE_CONTROL = 'no-cache'

/**
 * Registers `GET /v1/catalog`. The route needs no session: the catalog is the same for every
 * player and holds no player data.
 *
 * The body and its entity tag are computed once, here, because the game catalog is loaded once
 * at boot and never changes while the process runs. Every answer carries `ETag` and
 * `Cache-Control`; a request whose `If-None-Match` matches the tag gets `304` with no body.
 *
 * @param app Fastify instance.
 * @param services Services of the API; only `catalog` is read.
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
