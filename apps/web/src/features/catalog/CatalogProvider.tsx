import { t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import { useEffect, useState, type ReactNode } from 'react'
import { fetchCatalog } from './api'
import { CatalogContext, type CatalogState } from './catalogContext'
import { ErrorState, LoadingState } from '../../components/feedback/StateMessages'

type CatalogProviderProps = {
  children: ReactNode
}

/**
 * Renders its children only when the catalog is ready, so every page below it can read it with
 * `useCatalog`.
 */
export function CatalogProvider({ children }: CatalogProviderProps) {
  const [state, setState] = useState<CatalogState>({ status: 'loading' })
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    let isCancelled = false
    fetchCatalog().then(
      (catalog) => {
        if (!isCancelled) {
          setState({ status: 'ready', catalog })
        }
      },
      () => {
        if (!isCancelled) {
          setState({ status: 'failed' })
        }
      },
    )

    return () => {
      isCancelled = true
    }
  }, [attempt])

  function retry() {
    setState({ status: 'loading' })
    setAttempt((previous) => previous + 1)
  }

  return (
    <CatalogContext.Provider value={state}>
      {state.status === 'ready' ? (
        children
      ) : state.status === 'loading' ? (
        <LoadingState>
          <Trans>Loading game catalog...</Trans>
        </LoadingState>
      ) : (
        <ErrorState message={t`The game catalog could not be loaded.`} onRetry={retry} />
      )}
    </CatalogContext.Provider>
  )
}
