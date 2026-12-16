import type { Plugin } from 'vite'
import { resolveApiBaseUrl } from '../src/api/apiUrl'

/**
 * Sources of Google Identity Services, which `GoogleSignInButton` loads when the build has a
 * Google client id: its script, its stylesheet, and the frame and requests of the button
 * (https://developers.google.com/identity/gsi/web/guides/get-google-api-clientid#content_security_policy).
 */
export const GOOGLE_IDENTITY_SOURCES = {
  script: 'https://accounts.google.com/gsi/client',
  style: 'https://accounts.google.com/gsi/style',
  frame: 'https://accounts.google.com/gsi/',
  connect: 'https://accounts.google.com/gsi/',
} as const

/** What the Content-Security-Policy of a build depends on: the build's `VITE_*` values. */
export type ContentSecurityPolicyOptions = {
  /** `VITE_API_URL` of the build, `undefined` when it is not set (see `resolveApiBaseUrl`). */
  apiUrl: string | undefined
  /** Whether the build has a Google client id, so the app loads Google Identity Services. */
  googleSignIn: boolean
}

/**
 * The origin the app must be allowed to connect to for the API, besides its own.
 *
 * @param apiBaseUrl The resolved base URL of the API (`resolveApiBaseUrl`).
 * @returns `null` when the API is on the web app's origin (an empty base or a path), which
 *   `'self'` covers; the origin of the URL otherwise.
 * @throws TypeError When the base URL is neither empty, a path nor an absolute URL.
 */
export function apiConnectSource(apiBaseUrl: string): string | null {
  if (apiBaseUrl === '' || (apiBaseUrl.startsWith('/') && !apiBaseUrl.startsWith('//'))) {
    return null
  }

  return new URL(apiBaseUrl).origin
}

/**
 * The Content-Security-Policy of a web build. Everything the app loads comes from its own origin,
 * except the API when it is on another origin and Google Identity Services when Google sign-in is
 * configured. No inline script or style is allowed: the build has none, and React sets `style`
 * props through the DOM, which the policy does not restrict.
 *
 * `frame-ancestors` is not here: browsers ignore it in a `<meta>` element, so the web image sends
 * it as a header (`apps/web/security-headers.conf`).
 *
 * @param options The values of the build.
 * @returns The policy, directives separated by `; `.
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
 * Vite plugin that writes the Content-Security-Policy of the build into `index.html`, as the first
 * element of `<head>` (`<meta http-equiv="Content-Security-Policy">`), so it applies to everything
 * the page loads. The policy follows the build's own `VITE_API_URL` and `VITE_GOOGLE_CLIENT_ID`,
 * which are compiled into the bundle, so a build always allows exactly the API it calls, and the
 * policy travels with the files to any static server.
 *
 * It runs for `vite build` only: the dev server injects inline scripts for hot reloading.
 *
 * @returns The plugin.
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
