import type { Plugin } from 'vite'
import { resolveApiBaseUrl } from '../src/api/apiUrl'

/**
 * Which `GoogleSignInButton` loads when the build has a Google client id
 * (https://developers.google.com/identity/gsi/web/guides/get-google-api-clientid#content_security_policy).
 */
export const GOOGLE_IDENTITY_SOURCES = {
  script: 'https://accounts.google.com/gsi/client',
  style: 'https://accounts.google.com/gsi/style',
  frame: 'https://accounts.google.com/gsi/',
  connect: 'https://accounts.google.com/gsi/',
  /**
   * Google's script puts a `<style>` element, `style` attributes and a `data:` image in the page to
   * draw its button. Without them the button is a logo as large as the page. The attributes take no
   * nonce, and a hash of the element breaks the button when Google changes its styles.
   */
  buttonStyle: "'unsafe-inline'",
  buttonImage: 'data:',
} as const

/** What Sign in with Apple loads when the build has its client id. Its window is not a frame. */
export const APPLE_SIGN_IN_SCRIPT_SOURCE =
  'https://appleid.cdn-apple.com/appleauth/static/jsapi/appleid/'

/**
 * What Stripe.js and its embedded checkout load when the build has a publishable key
 * (https://docs.stripe.com/security/guide#content-security-policy).
 */
export const STRIPE_SOURCES = {
  script: ['https://js.stripe.com', 'https://*.js.stripe.com', 'https://checkout.stripe.com'],
  frame: [
    'https://js.stripe.com',
    'https://*.js.stripe.com',
    'https://hooks.stripe.com',
    'https://checkout.stripe.com',
  ],
  connect: ['https://api.stripe.com', 'https://checkout.stripe.com'],
  image: ['https://*.stripe.com'],
} as const

type ContentSecurityPolicyOptions = {
  /** `undefined` when it is not set (see `resolveApiBaseUrl`). */
  apiUrl: string | undefined
  /** Whether the build has a Google client id. */
  googleSignIn: boolean
  /** Whether the build has an Apple client id. */
  appleSignIn: boolean
  /** Whether the build has a Stripe publishable key. */
  stripePayments: boolean
}

export function apiConnectSource(apiBaseUrl: string): string | null {
  if (apiBaseUrl === '' || (apiBaseUrl.startsWith('/') && !apiBaseUrl.startsWith('//'))) {
    return null
  }

  return new URL(apiBaseUrl).origin
}

/**
 * Everything comes from the app's own origin, except the API on another origin, Google Identity
 * Services, Sign in with Apple and Stripe. No inline script is allowed, and inline styles only in a build
 * with Google sign-in: React sets `style` props through the DOM, which the policy does not restrict.
 * `frame-ancestors` is not here: browsers ignore it in a `<meta>`
 * element, so the web image sends it as a header (`apps/web/security-headers.conf`).
 */
export function contentSecurityPolicy({
  apiUrl,
  googleSignIn,
  appleSignIn,
  stripePayments,
}: ContentSecurityPolicyOptions) {
  const api = apiConnectSource(resolveApiBaseUrl(apiUrl))
  const google = (source: string) => (googleSignIn ? [source] : [])
  const stripe = (sources: readonly string[]) => (stripePayments ? sources : [])
  const frames = [...google(GOOGLE_IDENTITY_SOURCES.frame), ...stripe(STRIPE_SOURCES.frame)]

  const directives: Array<[string, ...string[]]> = [
    ['default-src', "'self'"],
    [
      'script-src',
      "'self'",
      ...google(GOOGLE_IDENTITY_SOURCES.script),
      ...(appleSignIn ? [APPLE_SIGN_IN_SCRIPT_SOURCE] : []),
      ...stripe(STRIPE_SOURCES.script),
    ],
    [
      'style-src',
      "'self'",
      ...google(GOOGLE_IDENTITY_SOURCES.style),
      ...google(GOOGLE_IDENTITY_SOURCES.buttonStyle),
    ],
    [
      'img-src',
      "'self'",
      ...google(GOOGLE_IDENTITY_SOURCES.buttonImage),
      ...stripe(STRIPE_SOURCES.image),
    ],
    ['font-src', "'self'"],
    [
      'connect-src',
      "'self'",
      ...(api === null ? [] : [api]),
      ...google(GOOGLE_IDENTITY_SOURCES.connect),
      ...stripe(STRIPE_SOURCES.connect),
    ],
    ['frame-src', ...(frames.length > 0 ? frames : ["'none'"])],
    ['worker-src', "'none'"],
    ['object-src', "'none'"],
    ['base-uri', "'self'"],
    ['form-action', "'self'"],
  ]

  return directives.map((directive) => directive.join(' ')).join('; ')
}

/**
 * Writes the policy as the first element of `<head>`, so it applies to everything the page loads
 * and travels with the files to any static server. For `vite build` only: the dev server injects
 * inline scripts for hot reloading.
 */
export function contentSecurityPolicyPlugin(): Plugin {
  let policy = ''

  return {
    name: 'beltwork:content-security-policy',
    apply: 'build',
    configResolved(config) {
      const env = config.env as Record<string, string | undefined>
      policy = contentSecurityPolicy({
        apiUrl: env.VITE_API_URL,
        googleSignIn: (env.VITE_GOOGLE_CLIENT_ID ?? '') !== '',
        appleSignIn: (env.VITE_APPLE_CLIENT_ID ?? '') !== '',
        stripePayments: (env.VITE_STRIPE_PUBLISHABLE_KEY ?? '') !== '',
      })
    },
    transformIndexHtml() {
      return [
        {
          tag: 'meta',
          attrs: { 'http-equiv': 'Content-Security-Policy', content: policy },
          injectTo: 'head-prepend',
        },
      ]
    },
  }
}
