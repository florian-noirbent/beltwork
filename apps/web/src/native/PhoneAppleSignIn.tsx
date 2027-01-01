import {
  AppleSignInForm,
  LinkAppleForm,
  type AppleSignInProps,
  type LinkAppleProps,
} from '../features/auth/AppleSignInForms'
import { ProviderButton, type SignInButtonProps } from '../features/auth/ProviderButton'
import { askAppleCredential, canSignInWithApple } from './phoneSignIn'

/** `AppleSignIn` of `features/auth/appleSignIn.tsx` in the phone apps: on an iPhone or iPad only. */
export function PhoneAppleSignIn(props: AppleSignInProps) {
  return canSignInWithApple() ? <AppleSignInForm Button={PhoneAppleButton} {...props} /> : null
}

/** `LinkApple`, in the same way. */
export function PhoneLinkApple(props: LinkAppleProps) {
  return canSignInWithApple() ? <LinkAppleForm Button={PhoneAppleButton} {...props} /> : null
}

function PhoneAppleButton(props: SignInButtonProps) {
  return <ProviderButton provider="apple" askIdToken={askIdToken} {...props} />
}

async function askIdToken() {
  return (await askAppleCredential())?.idToken ?? null
}
