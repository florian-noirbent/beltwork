import { isAppOrigin } from '@beltwork/contracts'
import type { AnalyticsPlatform } from '../infra/analytics-activity.js'

/** The scheme of the pages of the iOS app (`APP_ORIGINS` of the contracts). */
const IOS_APP_SCHEME = 'capacitor:'

/** `Mobi` is what browsers on phones share. A tablet counts as a desktop unless it says so. */
const PHONE_BROWSER = /Mobi/i

/** Where the player of a request plays. The user agent itself is not stored. */
export function platformOfRequest(headers: {
  origin?: string
  'user-agent'?: string
}): AnalyticsPlatform {
  if (isAppOrigin(headers.origin)) {
    return headers.origin?.startsWith(IOS_APP_SCHEME) ? 'ios' : 'android'
  }
  return PHONE_BROWSER.test(headers['user-agent'] ?? '') ? 'web_phone' : 'web_desktop'
}
