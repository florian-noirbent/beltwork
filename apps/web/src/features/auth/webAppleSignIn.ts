import { APPLE_RETURN_PATH } from '@beltwork/contracts'
import { LANGUAGE_DETAILS } from '../../i18n/languages'
import { pageLanguage } from '../../i18n/pageLanguage'
import { isNativeApp } from '../../native/nativeApp'

/** With the language of the window that it opens, such as `fr_FR`. */
function scriptUrl(): string {
  const locale = LANGUAGE_DETAILS[pageLanguage()].locale.replace('-', '_')
  return `https://appleid.cdn-apple.com/appleauth/static/jsapi/appleid/1/${locale}/appleid.auth.js`
}

/** A request that stalls must not keep a player from deleting the account. */
const SCRIPT_TIMEOUT_MS = 10_000

/** The player closed Apple's window, pressed "Cancel" in it, or opened it a second time. */
const CANCELED = [
  'popup_closed_by_user',
  'user_cancelled_authorize',
  'user_trigger_new_signin_flow',
]

export type AppleCredential = {
  idToken: string
  /** Works once, within five minutes. */
  authorizationCode: string
}

type AppleAuth = {
  init: (config: Record<string, unknown>) => void
  signIn: () => Promise<{ authorization: { id_token: string; code: string } }>
}

type AppleWindow = Window & { AppleID?: { auth: AppleAuth } }

/** In a browser. The phone apps ask the phone (`native/phoneSignIn.ts`). */
export function canSignInWithAppleOnWeb(): boolean {
  return !isNativeApp() && Boolean(import.meta.env.VITE_APPLE_CLIENT_ID)
}

let appleAuth: Promise<AppleAuth> | null = null

/**
 * Apple's script, loaded once and again after a failure. Call it before the player presses a button:
 * a browser may block a window that opens long after the press.
 */
export function loadAppleAuth(): Promise<AppleAuth> {
  appleAuth ??= new Promise<AppleAuth>((resolve, reject) => {
    const script = document.createElement('script')
    script.src = scriptUrl()
    script.async = true
    const fail = () => {
      window.clearTimeout(timer)
      appleAuth = null
      script.remove()
      reject(new Error("Apple's script did not load"))
    }
    const timer = window.setTimeout(fail, SCRIPT_TIMEOUT_MS)
    script.addEventListener('error', fail)
    script.addEventListener('load', () => {
      const auth = (window as AppleWindow).AppleID?.auth
      if (auth === undefined) {
        fail()
        return
      }
      window.clearTimeout(timer)
      auth.init({
        clientId: import.meta.env.VITE_APPLE_CLIENT_ID,
        scope: 'email',
        redirectURI: window.location.origin + APPLE_RETURN_PATH,
        usePopup: true,
      })
      resolve(auth)
    })
    document.head.appendChild(script)
  })
  return appleAuth
}

/** Opens Apple's window. `null` when the player closes it. */
export async function askAppleCredentialOnWeb(): Promise<AppleCredential | null> {
  const auth = await loadAppleAuth()
  try {
    const { authorization } = await auth.signIn()
    return { idToken: authorization.id_token, authorizationCode: authorization.code }
  } catch (error) {
    if (CANCELED.includes((error as { error?: string } | null)?.error ?? '')) {
      return null
    }
    throw error
  }
}
