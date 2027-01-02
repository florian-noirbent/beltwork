import { t } from '@lingui/core/macro'
import type { Profile } from '../../types/app'
import { canSignInWithAppleOnWeb } from './webAppleSignIn'

const APPLE_RELAY_DOMAIN = '@privaterelay.appleid.com'

/** How a player with an account can sign in elsewhere. */
export function signInText(profile: Profile): string {
  if (!profile.hasPassword && profile.googleLinked) {
    return t`Sign in with Google to play on any device.`
  }
  if (!profile.hasPassword && profile.appleLinked) {
    return canSignInWithAppleOnWeb()
      ? t`Sign in with Apple in any browser. To play in the Android app too, set a password on the account page.`
      : t`Sign in with Apple on an iPhone or iPad. To play on other devices too, set a password on the account page.`
  }
  return t`Sign in with ${profile.email} to play on any device.`
}

/** The accounts that a player can link, as part of a sentence. */
export function linkableAccountsText(): string {
  return canSignInWithAppleOnWeb() ? t`Google or Apple` : t`Google, or Apple in the iPhone app`
}

/** Of an Apple account that gives no email, or hides it: the player may not know the one it has. */
export function isEmailUnknown(email: string): boolean {
  return email === '' || email.endsWith(APPLE_RELAY_DOMAIN)
}
