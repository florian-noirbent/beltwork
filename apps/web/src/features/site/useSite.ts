import type { SiteResponse } from '@beltwork/contracts'
import { useEffect, useState } from 'react'
import { loadedSite, loadSite } from './siteCache'

type SiteState = {
  /** `null` until it is loaded. */
  site: SiteResponse | null
  hasFailed: boolean
}

/** Who publishes the game and whether the server can send emails, loaded once per page load. */
export function useSite(): SiteState {
  const [state, setState] = useState<SiteState>(() => ({ site: loadedSite(), hasFailed: false }))

  useEffect(() => {
    let isCancelled = false
    loadSite().then(
      (site) => {
        if (!isCancelled) {
          setState({ site, hasFailed: false })
        }
      },
      () => {
        if (!isCancelled) {
          setState({ site: null, hasFailed: true })
        }
      },
    )
    return () => {
      isCancelled = true
    }
  }, [])

  return state
}
