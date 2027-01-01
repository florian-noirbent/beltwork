import type { HtmlTagDescriptor, ResolvedConfig } from 'vite'
import { describe, expect, it } from 'vitest'
import {
  apiConnectSource,
  contentSecurityPolicy,
  contentSecurityPolicyPlugin,
  APPLE_SIGN_IN_SCRIPT_SOURCE,
  GOOGLE_IDENTITY_SOURCES,
  STRIPE_SOURCES,
} from './contentSecurityPolicy'

function directive(policy: string, name: string): string[] | undefined {
  const found = policy
    .split('; ')
    .map((entry) => entry.split(' '))
    .find(([directiveName]) => directiveName === name)
  return found?.slice(1)
}

describe('apiConnectSource', () => {
  it('needs no source when the API is on the origin of the web app', () => {
    expect(apiConnectSource('')).toBeNull()
    expect(apiConnectSource('/api')).toBeNull()
  })

  it('is the origin of an API on another origin, without its path', () => {
    expect(apiConnectSource('http://localhost:3000')).toBe('http://localhost:3000')
    expect(apiConnectSource('https://api.example.test/base/')).toBe('https://api.example.test')
  })

  it('refuses a value that is neither empty, a path nor an absolute URL', () => {
    expect(() => apiConnectSource('api.example.test')).toThrow(TypeError)
    expect(() => apiConnectSource('//api.example.test')).toThrow(TypeError)
  })
})

describe('contentSecurityPolicy', () => {
  it('allows only the own origin for a same-origin build without Google sign-in', () => {
    const policy = contentSecurityPolicy({
      apiUrl: '',
      googleSignIn: false,
      appleSignIn: false,
      stripePayments: false,
    })

    expect(policy).toBe(
      [
        "default-src 'self'",
        "script-src 'self'",
        "style-src 'self'",
        "img-src 'self'",
        "font-src 'self'",
        "connect-src 'self'",
        "frame-src 'none'",
        "worker-src 'none'",
        "object-src 'none'",
        "base-uri 'self'",
        "form-action 'self'",
      ].join('; '),
    )
  })

  it('allows connections to the API origin of the build', () => {
    const policy = contentSecurityPolicy({
      apiUrl: 'https://api.example.test',
      googleSignIn: false,
      appleSignIn: false,
      stripePayments: false,
    })

    expect(directive(policy, 'connect-src')).toEqual(["'self'", 'https://api.example.test'])
  })

  it('allows the local API when VITE_API_URL is not set, as the client does', () => {
    const policy = contentSecurityPolicy({
      apiUrl: undefined,
      googleSignIn: false,
      appleSignIn: false,
      stripePayments: false,
    })

    expect(directive(policy, 'connect-src')).toEqual(["'self'", 'http://localhost:3000'])
  })

  it('allows the sources of Google Identity Services when Google sign-in is configured', () => {
    const policy = contentSecurityPolicy({
      apiUrl: '',
      googleSignIn: true,
      appleSignIn: false,
      stripePayments: false,
    })

    expect(directive(policy, 'script-src')).toEqual(["'self'", GOOGLE_IDENTITY_SOURCES.script])
    expect(directive(policy, 'style-src')).toEqual([
      "'self'",
      GOOGLE_IDENTITY_SOURCES.style,
      "'unsafe-inline'",
    ])
    expect(directive(policy, 'img-src')).toEqual(["'self'", 'data:'])
    expect(directive(policy, 'connect-src')).toEqual(["'self'", GOOGLE_IDENTITY_SOURCES.connect])
    expect(directive(policy, 'frame-src')).toEqual([GOOGLE_IDENTITY_SOURCES.frame])
  })

  it("allows the sources of Stripe's embedded checkout when payments are configured", () => {
    const policy = contentSecurityPolicy({
      apiUrl: '',
      googleSignIn: true,
      appleSignIn: false,
      stripePayments: true,
    })

    expect(directive(policy, 'script-src')).toEqual([
      "'self'",
      GOOGLE_IDENTITY_SOURCES.script,
      ...STRIPE_SOURCES.script,
    ])
    expect(directive(policy, 'img-src')).toEqual(["'self'", 'data:', ...STRIPE_SOURCES.image])
    expect(directive(policy, 'connect-src')).toEqual([
      "'self'",
      GOOGLE_IDENTITY_SOURCES.connect,
      ...STRIPE_SOURCES.connect,
    ])
    expect(directive(policy, 'frame-src')).toEqual([
      GOOGLE_IDENTITY_SOURCES.frame,
      ...STRIPE_SOURCES.frame,
    ])
  })

  it('never allows inline scripts, eval or framing by other sites through the meta element', () => {
    const policy = contentSecurityPolicy({
      apiUrl: 'http://localhost:3000',
      googleSignIn: true,
      appleSignIn: false,
      stripePayments: true,
    })

    expect(policy.replace(/style-src [^;]*/, '')).not.toContain('unsafe-')
    // Browsers ignore frame-ancestors in a meta element; the nginx header carries it.
    expect(directive(policy, 'frame-ancestors')).toBeUndefined()
  })

  it('allows no inline style in a build without Google sign-in', () => {
    const policy = contentSecurityPolicy({
      apiUrl: '',
      googleSignIn: false,
      appleSignIn: false,
      stripePayments: true,
    })

    expect(policy).not.toContain('unsafe-')
  })
})

describe('contentSecurityPolicyPlugin', () => {
  /** With the given `VITE_*` values. */
  function tagsFor(env: Record<string, string>): HtmlTagDescriptor[] {
    const plugin = contentSecurityPolicyPlugin()
    const configResolved = plugin.configResolved as (config: ResolvedConfig) => void
    const transformIndexHtml = plugin.transformIndexHtml as () => HtmlTagDescriptor[]
    configResolved({ env } as unknown as ResolvedConfig)
    return transformIndexHtml()
  }

  it('applies to builds only, not to the dev server', () => {
    expect(contentSecurityPolicyPlugin().apply).toBe('build')
  })

  it('adds the policy of the build as the first element of the head', () => {
    const tags = tagsFor({ VITE_API_URL: '', VITE_GOOGLE_CLIENT_ID: 'client-id' })

    expect(tags).toEqual([
      {
        tag: 'meta',
        attrs: {
          'http-equiv': 'Content-Security-Policy',
          content: contentSecurityPolicy({
            apiUrl: '',
            googleSignIn: true,
            appleSignIn: false,
            stripePayments: false,
          }),
        },
        injectTo: 'head-prepend',
      },
    ])
  })

  it('reads an empty Google client id as no Google sign-in', () => {
    const [tag] = tagsFor({ VITE_API_URL: 'http://localhost:3001', VITE_GOOGLE_CLIENT_ID: '' })

    expect(tag?.attrs?.content).toBe(
      contentSecurityPolicy({
        apiUrl: 'http://localhost:3001',
        googleSignIn: false,
        appleSignIn: false,
        stripePayments: false,
      }),
    )
  })

  it('allows the script of Apple only when the build has its client id', () => {
    const [without] = tagsFor({ VITE_API_URL: '', VITE_APPLE_CLIENT_ID: '' })
    const [withId] = tagsFor({ VITE_API_URL: '', VITE_APPLE_CLIENT_ID: 'client-id' })

    expect(without?.attrs?.content).not.toContain('apple.com')
    expect(directive(String(withId?.attrs?.content), 'script-src')).toEqual([
      "'self'",
      APPLE_SIGN_IN_SCRIPT_SOURCE,
    ])
  })

  it('allows Stripe only when the build has its publishable key', () => {
    const [without] = tagsFor({ VITE_API_URL: '', VITE_STRIPE_PUBLISHABLE_KEY: '' })
    const [withKey] = tagsFor({ VITE_API_URL: '', VITE_STRIPE_PUBLISHABLE_KEY: 'publishable-key' })

    expect(without?.attrs?.content).not.toContain('stripe.com')
    expect(withKey?.attrs?.content).toContain('stripe.com')
  })
})
