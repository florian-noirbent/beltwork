import { SESSION_ENDED, SESSION_TOKEN_HEADER } from '@beltwork/contracts'
import { isNativeApp } from '../native/nativeApp'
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
  const { readSessionToken, writeSessionToken } = await import('../native/appSession')
  const headers = new Headers(init.headers)
  const token = await readSessionToken()
  if (token !== null) {
    headers.set('authorization', `Bearer ${token}`)
  }
  const response = await fetch(url, { ...init, headers, credentials: 'omit' })
  const nextToken = response.headers.get(SESSION_TOKEN_HEADER)
  if (nextToken !== null) {
    await writeSessionToken(nextToken === SESSION_ENDED ? null : nextToken)
  }
  return response
}
