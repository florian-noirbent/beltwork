import { readFileSync } from 'node:fs'

const OFF = 'none'
const GOOGLE_SUFFIX = '.apps.googleusercontent.com'

/**
 * The settings of `ios/App/SignIn.xcconfig` as the variables that the web client reads
 * (`apps/web/src/native/phoneSignIn.ts`). It throws when they do not fit together.
 */
export function readSignInVariables(file) {
  return toSignInVariables(readFileSync(file, 'utf8'))
}

/** @param {string} text */
export function toSignInVariables(text) {
  const read = (name) => {
    const value = text.match(new RegExp(`^${name} = (\\S+)$`, 'm'))?.[1]
    if (value === undefined) {
      throw new Error(`SignIn.xcconfig: ${name} has no value`)
    }
    return value
  }
  const webClientId = read('GOOGLE_WEB_CLIENT_ID')
  const iosClientId = read('GOOGLE_IOS_CLIENT_ID_PREFIX')
  const hasApple = read('APPLE_SIGN_IN') === 'YES'

  if (webClientId !== OFF && !webClientId.endsWith(GOOGLE_SUFFIX)) {
    throw new Error(`SignIn.xcconfig: GOOGLE_WEB_CLIENT_ID must end with ${GOOGLE_SUFFIX}`)
  }
  if (iosClientId.endsWith(GOOGLE_SUFFIX)) {
    throw new Error(
      `SignIn.xcconfig: GOOGLE_IOS_CLIENT_ID_PREFIX must not end with ${GOOGLE_SUFFIX}`,
    )
  }
  if (iosClientId !== OFF && (webClientId === OFF || !hasApple)) {
    throw new Error(
      'SignIn.xcconfig: Google sign-in on iOS needs GOOGLE_WEB_CLIENT_ID, and APPLE_SIGN_IN = YES, which Apple requires beside it',
    )
  }
  return {
    VITE_APP_GOOGLE_CLIENT_ID: webClientId === OFF ? '' : webClientId,
    VITE_APP_GOOGLE_ON_IOS: String(iosClientId !== OFF),
    VITE_APP_APPLE_SIGN_IN: String(hasApple),
  }
}
