import { createCatalog, type Catalog } from '../../features/catalog/catalog'
import { buildCatalogResponse } from './apiResponses'

export function buildTestCatalog(): Catalog {
  return createCatalog(buildCatalogResponse())
}
