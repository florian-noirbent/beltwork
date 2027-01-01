import { AppleSignIn, SignInScope } from '@capawesome/capacitor-apple-sign-in'
import { GoogleSignIn } from '@capawesome/capacitor-google-sign-in'
import { Capacitor, registerPlugin } from '@capacitor/core'

/**
 * The sign-in with an account of the phone. `apps/mobile/ios/App/SignIn.xcconfig` turns each on, and
 * the build of the app (`apps/mobile/scripts/build-web.mjs`) passes it on as these variables.
 */

export function canSignInWithGoogle(): boolean {
  const { VITE_APP_GOOGLE_CLIENT_ID, VITE_APP_GOOGLE_ON_IOS } = import.meta.env
  return (
    Boolean(VITE_APP_GOOGLE_CLIENT_ID) &&
    (Capacitor.getPlatform() !== 'ios' || VITE_APP_GOOGLE_ON_IOS === 'true')
  )
}

/** On an iPhone or iPad only. */
export function canSignInWithApple(): boolean {
  return Capacitor.getPlatform() === 'ios' && import.meta.env.VITE_APP_APPLE_SIGN_IN === 'true'
}

/** The ID token, or `null` when the player closes Google's window. */
export async function askGoogleIdToken(): Promise<string | null> {
  return unlessCanceled(async () => {
    await GoogleSignIn.initialize({ clientId: import.meta.env.VITE_APP_GOOGLE_CLIENT_ID ?? '' })
    const { idToken } = await GoogleSignIn.signIn()
    return idToken
  })
}

type GoogleAccountOfferPlugin = {
  show(options: { clientId: string }): Promise<{ idToken: string } | undefined>
  close(): Promise<void>
}

/** `GoogleAccountOfferPlugin.java` of the Android app. */
const GoogleAccountOffer = registerPlugin<GoogleAccountOfferPlugin>('GoogleAccountOffer')

/** On Android only: iPhones have no such sheet. */
export function canOfferGoogleAccount(): boolean {
  return Capacitor.getPlatform() === 'android' && canSignInWithGoogle()
}

/**
 * Opens Google's sheet with the accounts of the phone, without a press of a button. The ID token, or
 * `null` when the player picks none or the phone has none.
 */
export async function offerGoogleAccount(): Promise<string | null> {
  const answer = await GoogleAccountOffer.show({
    clientId: import.meta.env.VITE_APP_GOOGLE_CLIENT_ID ?? '',
  })
  return answer?.idToken ?? null
}

export function closeGoogleAccountOffer(): Promise<void> {
  return GoogleAccountOffer.close()
}

type AppleCredential = {
  idToken: string
  /** Works once, within five minutes. */
  authorizationCode: string
}

/** `null` when the player closes Apple's window. */
export async function askAppleCredential(): Promise<AppleCredential | null> {
  return unlessCanceled(async () => {
    const { idToken, authorizationCode } = await AppleSignIn.signIn({
      scopes: [SignInScope.Email],
    })
    if (idToken === '') {
      throw new Error('Apple gave no token')
    }
    return { idToken, authorizationCode }
  })
}

async function unlessCanceled<Result>(ask: () => Promise<Result>): Promise<Result | null> {
  try {
    return await ask()
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'SIGN_IN_CANCELED') {
      return null
    }
    throw error
  }
}
