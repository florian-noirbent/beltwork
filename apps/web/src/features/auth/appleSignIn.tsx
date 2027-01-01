import { lazy, Suspense, useEffect } from 'react'
import { isNativeApp } from '../../native/nativeApp'
import {
  AppleSignInForm,
  LinkAppleForm,
  type AppleSignInProps,
  type LinkAppleProps,
} from './AppleSignInForms'
import { ProviderButton, type SignInButtonProps } from './ProviderButton'
import { askAppleCredentialOnWeb, canSignInWithAppleOnWeb, loadAppleAuth } from './webAppleSignIn'

/** Sign in with Apple, in the iPhone app and on the website. Where it is off, this shows nothing. */

const PhoneAppleSignIn = isNativeApp()
  ? lazy(() =>
      import('../../native/PhoneAppleSignIn').then((module) => ({
        default: module.PhoneAppleSignIn,
      })),
    )
  : null

const PhoneLinkApple = isNativeApp()
  ? lazy(() =>
      import('../../native/PhoneAppleSignIn').then((module) => ({
        default: module.PhoneLinkApple,
      })),
    )
  : null

export function AppleSignIn(props: AppleSignInProps) {
  if (PhoneAppleSignIn !== null) {
    return (
      <Suspense fallback={null}>
        <PhoneAppleSignIn {...props} />
      </Suspense>
    )
  }
  return canSignInWithAppleOnWeb() ? <AppleSignInForm Button={WebAppleButton} {...props} /> : null
}

export function LinkApple(props: LinkAppleProps) {
  if (PhoneLinkApple !== null) {
    return (
      <Suspense fallback={null}>
        <PhoneLinkApple {...props} />
      </Suspense>
    )
  }
  return canSignInWithAppleOnWeb() ? <LinkAppleForm Button={WebAppleButton} {...props} /> : null
}

function WebAppleButton(props: SignInButtonProps) {
  useEffect(() => {
    // A failure shows when the player presses the button, which tries again.
    loadAppleAuth().catch(() => undefined)
  }, [])

  return <ProviderButton provider="apple" shape="pill" askIdToken={askIdToken} {...props} />
}

async function askIdToken() {
  return (await askAppleCredentialOnWeb())?.idToken ?? null
}
