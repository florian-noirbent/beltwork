import assert from 'node:assert/strict'
import { test } from 'node:test'
import { toSignInVariables } from './sign-in-settings.mjs'

const WEB_ID = '1-web.apps.googleusercontent.com'

const read = (web, ios, apple) =>
  toSignInVariables(
    `// a comment\nGOOGLE_WEB_CLIENT_ID = ${web}\nGOOGLE_IOS_CLIENT_ID_PREFIX = ${ios}\nAPPLE_SIGN_IN = ${apple}\n`,
  )

for (const [web, ios, apple, clientId, onIos, hasApple] of [
  ['none', 'none', 'NO', '', 'false', 'false'],
  [WEB_ID, 'none', 'NO', WEB_ID, 'false', 'false'],
  ['none', 'none', 'YES', '', 'false', 'true'],
  [WEB_ID, '1-ios', 'YES', WEB_ID, 'true', 'true'],
]) {
  test(`reads ${web}, ${ios} and ${apple}`, () => {
    assert.deepEqual(read(web, ios, apple), {
      VITE_APP_GOOGLE_CLIENT_ID: clientId,
      VITE_APP_GOOGLE_ON_IOS: onIos,
      VITE_APP_APPLE_SIGN_IN: hasApple,
    })
  })
}

test('refuses Google on iOS without Apple, which Apple requires, or without the website id', () => {
  assert.throws(() => read(WEB_ID, '1-ios', 'NO'), /Apple requires/)
  assert.throws(() => read('none', '1-ios', 'YES'), /GOOGLE_WEB_CLIENT_ID/)
})

test('refuses ids in the wrong form and missing values', () => {
  assert.throws(() => read('1-web', 'none', 'NO'), /must end with/)
  assert.throws(() => read(WEB_ID, WEB_ID, 'YES'), /must not end with/)
  assert.throws(() => read('', 'none', 'NO'), /has no value/)
})
