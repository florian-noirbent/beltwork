import { apiRoutes } from '@beltwork/contracts'
import { callRoute } from '../../api/contractClient'
import { createCatalog, type Catalog } from './catalog'

/**
 * Loads the game catalog. The response is parsed with its contract schema (see
 * `api/contractClient.ts` for the errors this throws).
 *
 * The API sends the catalog with an `ETag` and `Cache-Control: no-cache`, so the browser keeps
 * the body in its HTTP cache and revalidates it on each call. When the catalog did not change, the
 * API answers `304` to the browser, and `fetch` resolves with the cached body as a `200`: this
 * code never sees the `304`.
 *
 * @returns The catalog.
 */
export async function fetchCatalog(): Promise<Catalog> {
  return createCatalog(await callRoute(apiRoutes.catalog.getCatalog))
}
