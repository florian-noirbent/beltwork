import { apiRoutes } from '@beltwork/contracts'
import { callRoute } from '../../api/contractClient'
import { createCatalog, type Catalog } from './catalog'

/**
 * The browser keeps the body in its HTTP cache and revalidates it on each call: a `304` reaches
 * this code as the cached `200`.
 */
export async function fetchCatalog(): Promise<Catalog> {
  return createCatalog(await callRoute(apiRoutes.catalog.getCatalog))
}
