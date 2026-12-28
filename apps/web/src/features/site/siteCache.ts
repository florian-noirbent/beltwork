import { apiRoutes, type SiteResponse } from '@beltwork/contracts'
import { callRoute } from '../../api/contractClient'

let loading: Promise<SiteResponse> | null = null
let loaded: SiteResponse | null = null

/** One request per page load. A failed one is sent again by the next page that asks. */
export function loadSite(): Promise<SiteResponse> {
  loading ??= callRoute(apiRoutes.site.getSite).then(
    (site) => (loaded = site),
    (error: unknown) => {
      loading = null
      throw error
    },
  )
  return loading
}

export function loadedSite(): SiteResponse | null {
  return loaded
}

/** For the tests, which share the module. */
export function forgetSite() {
  loading = null
  loaded = null
}
