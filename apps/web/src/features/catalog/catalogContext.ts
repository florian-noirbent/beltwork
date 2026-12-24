import { createContext } from 'react'
import type { Catalog } from './catalog'

export type CatalogState =
  { status: 'loading' } | { status: 'ready'; catalog: Catalog } | { status: 'failed' }

export const CatalogContext = createContext<CatalogState | null>(null)
