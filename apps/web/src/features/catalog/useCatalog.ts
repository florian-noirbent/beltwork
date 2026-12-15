import { useContext } from 'react'
import type { Catalog } from './catalog'
import { CatalogContext } from './catalogContext'

/**
 * Reads the game catalog. `CatalogProvider` renders its children only once the catalog is
 * loaded, so inside it the catalog is always there.
 *
 * @returns The catalog.
 * @throws Error When called outside `CatalogProvider`, or before the catalog is ready.
 */
export function useCatalog(): Catalog {
  const state = useContext(CatalogContext)
  if (state === null) {
    throw new Error('useCatalog must be used within CatalogProvider')
  }

  if (state.status !== 'ready') {
    throw new Error('useCatalog must be used once the catalog is ready')
  }

  return state.catalog
}
