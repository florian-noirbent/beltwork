import type { HtmlTagDescriptor, ResolvedConfig } from 'vite'
import { describe, expect, it } from 'vitest'
import {
  apiConnectSource,
  contentSecurityPolicy,
  contentSecurityPolicyPlugin,
  GOOGLE_IDENTITY_SOURCES,
} from './contentSecurityPolicy'

/**
 * Reads one directive of a policy.
 *
 * @param policy The policy, directives separated by `; `.
 * @param name The directive name, such as `connect-src`.
 * @returns The directive's sources, or `undefined` when the policy does not have it.
 */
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
    const policy = contentSecurityPolicy({ apiUrl: '', googleSignIn: false })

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
    })

    expect(directive(policy, 'connect-src')).toEqual(["'self'", 'https://api.example.test'])
  })

  it('allows the local API when VITE_API_URL is not set, as the client does', () => {
    const policy = contentSecurityPolicy({ apiUrl: undefined, googleSignIn: false })

    expect(directive(policy, 'connect-src')).toEqual(["'self'", 'http://localhost:3000'])
  })

  it('allows the sources of Google Identity Services when Google sign-in is configured', () => {
    const policy = contentSecurityPolicy({ apiUrl: '', googleSignIn: true })

    expect(directive(policy, 'script-src')).toEqual(["'self'", GOOGLE_IDENTITY_SOURCES.script])
    expect(directive(policy, 'style-src')).toEqual(["'self'", GOOGLE_IDENTITY_SOURCES.style])
    expect(directive(policy, 'connect-src')).toEqual(["'self'", GOOGLE_IDENTITY_SOURCES.connect])
    expect(directive(policy, 'frame-src')).toEqual([GOOGLE_IDENTITY_SOURCES.frame])
  })

  it('never allows inline code, eval or framing by other sites through the meta element', () => {
    const policy = contentSecurityPolicy({ apiUrl: 'http://localhost:3000', googleSignIn: true })

    expect(policy).not.toContain('unsafe-')
    // Browsers ignore frame-ancestors in a meta element; the nginx header carries it.
    expect(directive(policy, 'frame-ancestors')).toBeUndefined()
  })
})

describe('contentSecurityPolicyPlugin', () => {
  /**
   * Runs the plugin's hooks as a build does, with the given `VITE_*` values.
   *
   * @param env The resolved environment of the build.
   * @returns The tags the plugin adds to `index.html`.
   */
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
          content: contentSecurityPolicy({ apiUrl: '', googleSignIn: true }),
        },
        injectTo: 'head-prepend',
      },
    ])
  })

  it('reads an empty Google client id as no Google sign-in', () => {
    const [tag] = tagsFor({ VITE_API_URL: 'http://localhost:3001', VITE_GOOGLE_CLIENT_ID: '' })

    expect(tag?.attrs?.content).toBe(
      contentSecurityPolicy({ apiUrl: 'http://localhost:3001', googleSignIn: false }),
    )
  })
})
