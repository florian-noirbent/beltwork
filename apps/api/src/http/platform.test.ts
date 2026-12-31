import { describe, expect, it } from 'vitest'
import { platformOfRequest } from './platform.js'

const PHONE =
  'Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36'
const DESKTOP =
  'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36'

describe('platformOfRequest', () => {
  it.each([
    ['the iOS app', { origin: 'capacitor://localhost', 'user-agent': PHONE }, 'ios'],
    ['the Android app', { origin: 'https://localhost', 'user-agent': PHONE }, 'android'],
    ['a browser on a phone', { origin: 'https://game.example', 'user-agent': PHONE }, 'web_phone'],
    ['a browser on a computer', { 'user-agent': DESKTOP }, 'web_desktop'],
    ['a client without a user agent', {}, 'web_desktop'],
  ])('tells %s', (_client, headers, platform) => {
    expect(platformOfRequest(headers)).toBe(platform)
  })
})
