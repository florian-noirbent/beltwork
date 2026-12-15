import { createCatalog, type Catalog } from '../../features/catalog/catalog'
import { buildCatalogResponse } from './apiResponses'

/**
 * The web catalog built from `buildCatalogResponse`, for tests of components that read names and
 * icons.
 *
 * @returns A catalog built the same way the app builds it from `GET /v1/catalog`.
 */
export function buildTestCatalog(): Catalog {
  return createCatalog(buildCatalogResponse())
}
