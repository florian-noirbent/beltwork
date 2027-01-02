import {
  APP_BUILD_HEADER,
  API_ERROR_STATUS,
  APP_OUTDATED_ERROR_CODE,
  PLAYER_IDLE_HEADER,
  SESSION_ENDED,
  SESSION_TOKEN_HEADER,
} from '@beltwork/contracts'
import { pageLanguage } from '../i18n/pageLanguage'
import { isNativeApp } from '../native/nativeApp'
import { markAppOutdated } from '../native/outdatedApp'
import { resolveApiBaseUrl } from './apiUrl'
import { isPlayerPresent } from './playerPresence'

export function apiBaseUrl(): string {
  return resolveApiBaseUrl(import.meta.env.VITE_API_URL)
}

/**
 * `fetch` of a path of the API with the player's session: the cookie in a browser, a bearer token in
 * the phone apps (`APP_ORIGINS` of the contracts). It tells the API when nobody uses the page
 * (`PLAYER_IDLE_HEADER`).
 */
export function apiFetch(path: string, init: RequestInit = {}): Promise<Response> {
  const url = `${apiBaseUrl()}${path}`
  const request = { ...init, headers: playerHeaders(init.headers) }
  return isNativeApp()
    ? fetchWithToken(url, request)
    : fetch(url, { ...request, credentials: 'include' })
}

/** With the language of the page, in which the API writes its emails. */
function playerHeaders(init: HeadersInit | undefined): Headers {
  const headers = new Headers(init)
  headers.set('accept-language', pageLanguage())
  if (!isPlayerPresent()) {
    headers.set(PLAYER_IDLE_HEADER, '1')
  }
  return headers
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
