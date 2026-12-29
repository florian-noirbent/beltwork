/**
 * The session of the phone apps. Their pages have an origin of their own, to which no browser sends
 * the session cookie of the game's site. So the API answers their sign-ins with the token in a
 * response header, and they send it back as `Authorization: Bearer <token>`.
 */

/** The origins that Capacitor gives the pages of the iOS and Android apps. */
export const APP_ORIGINS: readonly string[] = ['capacitor://localhost', 'https://localhost']

export function isAppOrigin(origin: string | undefined): boolean {
  return origin !== undefined && APP_ORIGINS.includes(origin)
}

/** Carries the new token of the session to an app, or `SESSION_ENDED`. */
export const SESSION_TOKEN_HEADER = 'x-session-token'

/** The build number of the app, sent with every request. A build made by hand may leave it out. */
export const APP_BUILD_HEADER = 'x-app-build'

/** Tells an app to forget its token. A token always has a dot. */
export const SESSION_ENDED = 'ended'
