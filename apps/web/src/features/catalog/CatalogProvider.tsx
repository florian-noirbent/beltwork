import { useEffect, useState, type ReactNode } from 'react'
import { fetchCatalog } from './api'
import { CatalogContext, type CatalogState } from './catalogContext'
import { ErrorState, LoadingState } from '../../components/feedback/StateMessages'

type CatalogProviderProps = {
  children: ReactNode
}

/**
 * Loads the game catalog once, and renders its children only when it is ready, so every page
 * below it can read names and icons with `useCatalog`. While the catalog loads it shows a status
 * line; when the request fails it shows the failure with a retry button.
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
        <LoadingState>Loading game catalog...</LoadingState>
      ) : (
        <ErrorState message="The game catalog could not be loaded." onRetry={retry} />
      )}
    </CatalogContext.Provider>
  )
}
