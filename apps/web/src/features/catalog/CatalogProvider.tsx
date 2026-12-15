import { useEffect, useState, type ReactNode } from 'react'
import { fetchCatalog } from './api'
import { CatalogContext, type CatalogState } from './catalogContext'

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
        <p role="status" className="text-sm text-slate-300">
          Loading game catalog...
        </p>
      ) : (
        <div role="alert" className="grid justify-items-start gap-2 text-sm text-red-200">
          <p className="m-0">The game catalog could not be loaded.</p>
          <button
            type="button"
            className="rounded-md border border-slate-300/35 bg-slate-800/75 px-3 py-2 text-slate-100 transition hover:bg-slate-700/80"
            onClick={retry}
          >
            Retry
          </button>
        </div>
      )}
    </CatalogContext.Provider>
  )
}
