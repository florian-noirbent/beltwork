import { SecureStorage, StorageErrorType } from '@aparajita/capacitor-secure-storage'
import { SessionStorageError } from './sessionStorageError'

/**
 * The session token of the phone apps, which takes the place of the session cookie. It is kept in the
 * Keychain on iOS and encrypted with the Keystore on Android: the system may clear the storage of the
 * page, and a guest who loses the token loses their station.
 *
 * A phone whose secure storage refuses the token gets it in the storage of the page instead, which
 * only the app can read. Otherwise the guest would lose the station when the app closes.
 */

const STORAGE_KEY = 'session'
const FALLBACK_KEY = 'beltwork-session'

let token: Promise<string | null> | null = null
let lastWrite: Promise<void> = Promise.resolve()

/** No later read would succeed. */
function isCorrupted(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    error.code === StorageErrorType.invalidData
  )
}

async function loadToken(): Promise<string | null> {
  const fallback = localStorage.getItem(FALLBACK_KEY)
  if (fallback !== null) {
    return fallback
  }
  try {
    const stored = await SecureStorage.get(STORAGE_KEY)
    return typeof stored === 'string' ? stored : null
  } catch (error) {
    console.error('the session could not be read', error)
    if (isCorrupted(error)) {
      await SecureStorage.clear().catch(() => undefined)
      return null
    }
    // Not kept, so the next request reads it again. The request fails rather than going out signed
    // out, which would offer the player a new station.
    token = null
    throw new SessionStorageError(error)
  }
}

/** Rejects with a `SessionStorageError` when the storage of the phone cannot be read. */
export function readSessionToken(): Promise<string | null> {
  token ??= loadToken()
  return token
}

/** `null` forgets the session. Resolves once it is stored, so that a sign-in outlives the app. */
export function writeSessionToken(next: string | null): Promise<void> {
  token = Promise.resolve(next)
  lastWrite = lastWrite.then(() => storeToken(next))
  return lastWrite
}

async function storeToken(next: string | null): Promise<void> {
  try {
    if (next === null) {
      localStorage.removeItem(FALLBACK_KEY)
      await SecureStorage.remove(STORAGE_KEY)
    } else {
      await SecureStorage.set(STORAGE_KEY, next)
      localStorage.removeItem(FALLBACK_KEY)
    }
  } catch (error) {
    console.error('the session could not be stored', error)
    if (next !== null) {
      localStorage.setItem(FALLBACK_KEY, next)
    }
  }
}
