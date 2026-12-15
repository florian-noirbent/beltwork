import { createContext } from 'react'
import type { Catalog } from './catalog'

/**
 * State of the catalog shared by `CatalogProvider`: `loading` until the first response,
 * `ready` with the catalog, or `failed` until the provider retries.
 */
export type CatalogState =
  { status: 'loading' } | { status: 'ready'; catalog: Catalog } | { status: 'failed' }

export const CatalogContext = createContext<CatalogState | null>(null)
