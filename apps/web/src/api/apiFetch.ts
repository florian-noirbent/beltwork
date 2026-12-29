import {
  APP_BUILD_HEADER,
  API_ERROR_STATUS,
  APP_OUTDATED_ERROR_CODE,
  SESSION_ENDED,
  SESSION_TOKEN_HEADER,
} from '@beltwork/contracts'
import { isNativeApp } from '../native/nativeApp'
import { markAppOutdated } from '../native/outdatedApp'
import { resolveApiBaseUrl } from './apiUrl'

export function apiBaseUrl(): string {
  return resolveApiBaseUrl(import.meta.env.VITE_API_URL)
}

/**
 * `fetch` of a path of the API with the player's session: the cookie in a browser, a bearer token in
 * the phone apps (`APP_ORIGINS` of the contracts).
 */
export function apiFetch(path: string, init: RequestInit = {}): Promise<Response> {
  const url = `${apiBaseUrl()}${path}`
  return isNativeApp() ? fetchWithToken(url, init) : fetch(url, { ...init, credentials: 'include' })
}

async function fetchWithToken(url: string, init: RequestInit): Promise<Response> {
  const [{ readSessionToken, writeSessionToken }, { readAppBuild }] = await Promise.all([
    import('../native/appSession'),
    import('../native/appBuild'),
  ])
  const headers = new Headers(init.headers)
  const token = await readSessionToken()
  if (token !== null) {
    headers.set('authorization', `Bearer ${token}`)
  }
  const build = await readAppBuild()
  if (build !== null) {
    headers.set(APP_BUILD_HEADER, build)
  }
  const response = await fetch(url, { ...init, headers, credentials: 'omit' })
  const nextToken = response.headers.get(SESSION_TOKEN_HEADER)
  if (nextToken !== null) {
    await writeSessionToken(nextToken === SESSION_ENDED ? null : nextToken)
  }
  if (response.status === API_ERROR_STATUS[APP_OUTDATED_ERROR_CODE]) {
    markAppOutdated()
  }
  return response
}
