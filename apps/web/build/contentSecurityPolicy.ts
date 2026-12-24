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
} as const

type ContentSecurityPolicyOptions = {
  /** `undefined` when it is not set (see `resolveApiBaseUrl`). */
  apiUrl: string | undefined
  /** Whether the build has a Google client id. */
  googleSignIn: boolean
}

export function apiConnectSource(apiBaseUrl: string): string | null {
  if (apiBaseUrl === '' || (apiBaseUrl.startsWith('/') && !apiBaseUrl.startsWith('//'))) {
    return null
  }

  return new URL(apiBaseUrl).origin
}

/**
 * Everything comes from the app's own origin, except the API on another origin and Google Identity
 * Services. No inline script or style is allowed: React sets `style` props through the DOM, which
 * the policy does not restrict. `frame-ancestors` is not here: browsers ignore it in a `<meta>`
 * element, so the web image sends it as a header (`apps/web/security-headers.conf`).
 */
export function contentSecurityPolicy({ apiUrl, googleSignIn }: ContentSecurityPolicyOptions) {
  const api = apiConnectSource(resolveApiBaseUrl(apiUrl))
  const google = (source: string) => (googleSignIn ? [source] : [])

  const directives: Array<[string, ...string[]]> = [
    ['default-src', "'self'"],
    ['script-src', "'self'", ...google(GOOGLE_IDENTITY_SOURCES.script)],
    ['style-src', "'self'", ...google(GOOGLE_IDENTITY_SOURCES.style)],
    ['img-src', "'self'"],
    ['font-src', "'self'"],
    [
      'connect-src',
      "'self'",
      ...(api === null ? [] : [api]),
      ...google(GOOGLE_IDENTITY_SOURCES.connect),
    ],
    ['frame-src', ...(googleSignIn ? [GOOGLE_IDENTITY_SOURCES.frame] : ["'none'"])],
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
