import { describe, expect, it } from 'vitest'
import { toSignInVariables } from '../../mobile/scripts/sign-in-settings.mjs'

const WEB_ID = '1-web.apps.googleusercontent.com'

const read = (web: string, ios: string, apple: string) =>
  toSignInVariables(
    `// a comment\nGOOGLE_WEB_CLIENT_ID = ${web}\nGOOGLE_IOS_CLIENT_ID_PREFIX = ${ios}\nAPPLE_SIGN_IN = ${apple}\n`,
  )

describe('the sign-in settings of the phone apps', () => {
  it.each([
    ['none', 'none', 'NO', '', 'false', 'false'],
    [WEB_ID, 'none', 'NO', WEB_ID, 'false', 'false'],
    ['none', 'none', 'YES', '', 'false', 'true'],
    [WEB_ID, '1-ios', 'YES', WEB_ID, 'true', 'true'],
  ])('reads %s, %s and %s', (web, ios, apple, clientId, onIos, hasApple) => {
    expect(read(web, ios, apple)).toEqual({
      VITE_APP_GOOGLE_CLIENT_ID: clientId,
      VITE_APP_GOOGLE_ON_IOS: onIos,
      VITE_APP_APPLE_SIGN_IN: hasApple,
    })
  })

  it('refuses Google on iOS without Apple, which Apple requires, or without the website id', () => {
    expect(() => read(WEB_ID, '1-ios', 'NO')).toThrow('Apple requires')
    expect(() => read('none', '1-ios', 'YES')).toThrow('GOOGLE_WEB_CLIENT_ID')
  })

  it('refuses ids in the wrong form and missing values', () => {
    expect(() => read('1-web', 'none', 'NO')).toThrow('must end with')
    expect(() => read(WEB_ID, WEB_ID, 'YES')).toThrow('must not end with')
    expect(() => read('', 'none', 'NO')).toThrow('has no value')
  })
})
