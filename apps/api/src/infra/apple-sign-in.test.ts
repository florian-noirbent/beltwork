import {
  createLocalJWKSet,
  decodeJwt,
  exportJWK,
  exportPKCS8,
  generateKeyPair,
  SignJWT,
} from 'jose'
import { beforeAll, describe, expect, it } from 'vitest'
import { createAppleSignIn } from './apple-sign-in.js'

const CLIENT_ID = 'uk.example.game'
const WEB_CLIENT_ID = 'uk.example.game.web'
const ISSUER = 'https://appleid.apple.com'

type KeyPair = Awaited<ReturnType<typeof generateKeyPair>>

let apple: KeyPair
let env: Parameters<typeof createAppleSignIn>[0]

beforeAll(async () => {
  apple = await generateKeyPair('RS256')
  const own = await generateKeyPair('ES256', { extractable: true })
  env = {
    APPLE_SIGN_IN_CLIENT_ID: CLIENT_ID,
    APPLE_SIGN_IN_TEAM_ID: 'TEAM',
    APPLE_SIGN_IN_KEY_ID: 'KEY',
    APPLE_SIGN_IN_PRIVATE_KEY: (await exportPKCS8(own.privateKey)).trim(),
    APPLE_SIGN_IN_WEB_CLIENT_ID: WEB_CLIENT_ID,
    WEB_APP_URL: 'https://beltwork.example',
  }
})

async function build(fetch?: typeof globalThis.fetch, settings = env) {
  const keys = createLocalJWKSet({ keys: [{ ...(await exportJWK(apple.publicKey)), kid: 'a' }] })
  const signIn = createAppleSignIn(settings, { keys, fetch })
  if (signIn === null) {
    throw new Error('Sign in with Apple is off')
  }
  return signIn
}

function token(
  claims: Record<string, unknown> = {},
  { audience = CLIENT_ID, issuer = ISSUER, key = apple, expires = '5m' } = {},
): Promise<string> {
  return new SignJWT({ sub: 'apple-1', ...claims })
    .setProtectedHeader({ alg: 'RS256', kid: 'a' })
    .setIssuer(issuer)
    .setAudience(audience)
    .setIssuedAt('-10m')
    .setExpirationTime(expires)
    .sign(key.privateKey)
}

describe('createAppleSignIn', () => {
  it('is off without its settings', () => {
    expect(createAppleSignIn({ ...env, APPLE_SIGN_IN_KEY_ID: undefined })).toBeNull()
  })

  it.each([true, 'true'])('reads the account and its proven email (%s)', async (verified) => {
    const { verifyIdentityToken } = await build()
    expect(
      await verifyIdentityToken(
        await token({ email: 'Ada@Example.com', email_verified: verified }),
      ),
    ).toEqual({ sub: 'apple-1', email: 'ada@example.com' })
  })

  it.each([
    {},
    { email: 'ada@example.com' },
    { email: 'ada@example.com', email_verified: 'false' },
    { email: '', email_verified: true },
  ])('gives no email that Apple does not prove: %j', async (claims) => {
    const { verifyIdentityToken } = await build()
    expect(await verifyIdentityToken(await token(claims))).toEqual({ sub: 'apple-1', email: null })
  })

  it('takes the tokens of the website only when it has its client id', async () => {
    const webToken = await token({}, { audience: WEB_CLIENT_ID })
    const both = await build()
    expect(await both.verifyIdentityToken(webToken)).toMatchObject({ sub: 'apple-1' })

    const appOnly = await build(undefined, { ...env, APPLE_SIGN_IN_WEB_CLIENT_ID: undefined })
    await expect(appOnly.verifyIdentityToken(webToken)).rejects.toThrow()
    await expect(appOnly.exchangeCode('code', 'web', ['apple-1'])).rejects.toThrow('off')
  })

  it('refuses the token of another app, issuer or signer, an old one, and one without an account', async () => {
    const { verifyIdentityToken } = await build()
    const refused = await Promise.all([
      token({}, { audience: 'uk.example.other' }),
      token({}, { issuer: 'https://accounts.google.com' }),
      token({}, { key: await generateKeyPair('RS256') }),
      token({}, { expires: '-1m' }),
      token({ sub: '' }),
      token({ sub: undefined }),
      Promise.resolve('not-a-token'),
    ])
    for (const identityToken of refused) {
      await expect(verifyIdentityToken(identityToken)).rejects.toThrow()
    }
  })

  /** Answers `auth/token` with a token of the account `sub`. */
  async function buildWithAnswers(sub: string, revokeStatus = 200) {
    const idToken = await token({ sub })
    const requests: { url: string; fields: Record<string, string> }[] = []
    const answer = (url: string, init: RequestInit) => {
      requests.push({ url, fields: Object.fromEntries(init.body as URLSearchParams) })
      return Promise.resolve(
        url.endsWith('/token')
          ? Response.json({ id_token: idToken, refresh_token: 'refresh' })
          : new Response(null, { status: revokeStatus }),
      )
    }
    return { signIn: await build(answer as typeof globalThis.fetch), requests }
  }

  it('exchanges the code and revokes the token', async () => {
    const { signIn, requests } = await buildWithAnswers('apple-1')

    await signIn.revokeAccess(await signIn.exchangeCode('code', 'app', ['apple-0', 'apple-1']))

    const [exchange, revocation] = requests
    expect(exchange.fields).not.toHaveProperty('redirect_uri')
    expect(exchange).toMatchObject({
      url: 'https://appleid.apple.com/auth/token',
      fields: { client_id: CLIENT_ID, grant_type: 'authorization_code', code: 'code' },
    })
    expect(decodeJwt(exchange.fields.client_secret)).toMatchObject({
      iss: 'TEAM',
      sub: CLIENT_ID,
      aud: ISSUER,
    })
    expect(revocation).toMatchObject({
      url: 'https://appleid.apple.com/auth/revoke',
      fields: { client_id: CLIENT_ID, token: 'refresh', token_type_hint: 'refresh_token' },
    })
  })

  it('speaks to Apple as the website for a code of the website', async () => {
    const { signIn, requests } = await buildWithAnswers('apple-1')

    await signIn.revokeAccess(await signIn.exchangeCode('code', 'web', ['apple-1']))

    const [exchange, revocation] = requests
    expect(exchange.fields).toMatchObject({
      client_id: WEB_CLIENT_ID,
      redirect_uri: 'https://beltwork.example/login',
    })
    expect(decodeJwt(exchange.fields.client_secret)).toMatchObject({ sub: WEB_CLIENT_ID })
    expect(revocation.fields).toMatchObject({ client_id: WEB_CLIENT_ID, token: 'refresh' })
  })

  it('does not touch another Apple account', async () => {
    const { signIn, requests } = await buildWithAnswers('apple-2')
    await expect(signIn.exchangeCode('code', 'app', ['apple-1'])).rejects.toThrow(
      'another Apple account',
    )
    expect(requests).toHaveLength(1)
  })

  it('reports a refusal of Apple', async () => {
    const { signIn } = await buildWithAnswers('apple-1', 400)
    await expect(signIn.revokeAccess({ client: 'app', refreshToken: 'refresh' })).rejects.toThrow(
      '400 to auth/revoke',
    )
  })
})
