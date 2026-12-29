import type { Profile } from '../../types/app'

const APPLE_RELAY_DOMAIN = '@privaterelay.appleid.com'

/** How a player with an account can sign in elsewhere. */
export function signInText(profile: Profile): string {
  if (!profile.hasPassword && profile.googleLinked) {
    return 'Sign in with Google to play on any device.'
  }
  if (!profile.hasPassword && profile.appleLinked) {
    return 'Sign in with Apple on an iPhone or iPad. To play on other devices too, set a password on the account page.'
  }
  return `Sign in with ${profile.email} to play on any device.`
}

/** Of an Apple account that gives no email, or hides it: the player may not know the one it has. */
export function isEmailUnknown(email: string): boolean {
  return email === '' || email.endsWith(APPLE_RELAY_DOMAIN)
}
