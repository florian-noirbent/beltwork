import type { ReactNode } from 'react'
import type { Catalog } from '../../features/catalog/catalog'
import { CatalogContext } from '../../features/catalog/catalogContext'
import { buildTestCatalog } from './catalog'

type CatalogTestProviderProps = {
  children: ReactNode
  /** The catalog to provide. Defaults to `buildTestCatalog()`. */
  catalog?: Catalog
}

/**
 * Provides a ready catalog to `useCatalog`, without the request that `CatalogProvider` sends.
 */
export function CatalogTestProvider({
  children,
  catalog = buildTestCatalog(),
}: CatalogTestProviderProps) {
  return (
    <CatalogContext.Provider value={{ status: 'ready', catalog }}>
      {children}
    </CatalogContext.Provider>
  )
}
