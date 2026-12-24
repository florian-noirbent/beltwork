import { useContext } from 'react'
import type { Catalog } from './catalog'
import { CatalogContext } from './catalogContext'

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
