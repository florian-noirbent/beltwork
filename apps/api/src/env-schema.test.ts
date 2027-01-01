import { describe, expect, it } from 'vitest'
import {
  DEVELOPMENT_SESSION_COOKIE_SECRET,
  EnvConfigError,
  MIN_PRODUCTION_METRICS_TOKEN_LENGTH,
  MIN_PRODUCTION_SESSION_COOKIE_SECRET_LENGTH,
  parseEnv,
} from './env-schema.js'

const productionSecret = 'x'.repeat(MIN_PRODUCTION_SESSION_COOKIE_SECRET_LENGTH)

/** Passes every check, to break one variable at a time. */
const validProduction = {
  NODE_ENV: 'production',
  SESSION_COOKIE_SECRET: productionSecret,
  METRICS_TOKEN: 'm'.repeat(MIN_PRODUCTION_METRICS_TOKEN_LENGTH),
  WEB_APP_URL: 'https://beltwork.example',
}

function refusal(source: Record<string, string | undefined>): string {
  try {
    parseEnv(source)
  } catch (error) {
    expect(error).toBeInstanceOf(EnvConfigError)
    return (error as EnvConfigError).message
  }
  throw new Error('parseEnv accepted the environment')
}

describe('parseEnv', () => {
  describe('outside production', () => {
    it('defaults to development with the development secret and no web app origin', () => {
      const env = parseEnv({})
      expect(env.NODE_ENV).toBe('development')
      expect(env.SESSION_COOKIE_SECRET).toBe(DEVELOPMENT_SESSION_COOKIE_SECRET)
      expect(env.WEB_APP_URL).toBeUndefined()
    })

    it('accepts a short secret in test', () => {
      expect(parseEnv({ NODE_ENV: 'test', SESSION_COOKIE_SECRET: 'short' }).NODE_ENV).toBe('test')
    })

    it('serves every build of the apps unless MIN_APP_BUILD is set', () => {
      expect(parseEnv({ MIN_APP_BUILD: '' }).MIN_APP_BUILD).toBe(0)
      expect(parseEnv({ MIN_APP_BUILD: '12' }).MIN_APP_BUILD).toBe(12)
      expect(refusal({ MIN_APP_BUILD: 'v12' })).toMatch(/MIN_APP_BUILD/)
    })

    it('treats an empty WEB_APP_URL as not set', () => {
      expect(parseEnv({ WEB_APP_URL: '' }).WEB_APP_URL).toBeUndefined()
    })
  })

  describe('in production', () => {
    it('accepts an explicit secret and web app origin', () => {
      const env = parseEnv(validProduction)
      expect(env.SESSION_COOKIE_SECRET).toBe(productionSecret)
      expect(env.WEB_APP_URL).toBe('https://beltwork.example')
    })

    it('refuses a missing session secret, which falls back to the public default', () => {
      expect(refusal({ ...validProduction, SESSION_COOKIE_SECRET: undefined })).toMatch(
        /SESSION_COOKIE_SECRET: must be set in production: the default secret is public/,
      )
    })

    it('refuses the default session secret set explicitly', () => {
      expect(
        refusal({ ...validProduction, SESSION_COOKIE_SECRET: DEVELOPMENT_SESSION_COOKIE_SECRET }),
      ).toMatch(/the default secret is public/)
    })

    it('refuses a session secret shorter than the minimum', () => {
      expect(
        refusal({
          ...validProduction,
          SESSION_COOKIE_SECRET: 'x'.repeat(MIN_PRODUCTION_SESSION_COOKIE_SECRET_LENGTH - 1),
        }),
      ).toMatch(new RegExp(`at least ${MIN_PRODUCTION_SESSION_COOKIE_SECRET_LENGTH} characters`))
    })

    it('requires WEB_APP_URL as the CORS origin', () => {
      expect(refusal({ ...validProduction, WEB_APP_URL: undefined })).toMatch(
        /WEB_APP_URL: must be set in production: it is the only origin CORS allows/,
      )
      expect(refusal({ ...validProduction, WEB_APP_URL: '' })).toMatch(/WEB_APP_URL/)
    })

    it('requires a METRICS_TOKEN of at least 32 characters', () => {
      expect(refusal({ ...validProduction, METRICS_TOKEN: undefined })).toMatch(
        /METRICS_TOKEN: must be set in production/,
      )
      expect(refusal({ ...validProduction, METRICS_TOKEN: '' })).toMatch(/METRICS_TOKEN/)
      expect(
        refusal({
          ...validProduction,
          METRICS_TOKEN: 'm'.repeat(MIN_PRODUCTION_METRICS_TOKEN_LENGTH - 1),
        }),
      ).toMatch(
        new RegExp(`METRICS_TOKEN: must be at least ${MIN_PRODUCTION_METRICS_TOKEN_LENGTH}`),
      )
    })

    it('lists every refusal at once', () => {
      const message = refusal({ NODE_ENV: 'production' })
      expect(message).toMatch(/SESSION_COOKIE_SECRET/)
      expect(message).toMatch(/METRICS_TOKEN/)
      expect(message).toMatch(/WEB_APP_URL/)
    })
  })

  describe('WEB_APP_URL', () => {
    it('keeps only the origin, the value CORS compares with the Origin header', () => {
      expect(parseEnv({ WEB_APP_URL: 'http://localhost:5173/' }).WEB_APP_URL).toBe(
        'http://localhost:5173',
      )
      expect(parseEnv({ WEB_APP_URL: 'https://beltwork.example/play' }).WEB_APP_URL).toBe(
        'https://beltwork.example',
      )
    })

    it('refuses a value that is not an http or https URL', () => {
      expect(refusal({ WEB_APP_URL: 'localhost:5173' })).toMatch(/WEB_APP_URL/)
      expect(refusal({ WEB_APP_URL: 'ftp://beltwork.example' })).toMatch(/WEB_APP_URL/)
    })
  })

  describe('auth rate limit', () => {
    it('defaults to 20 requests per minute', () => {
      const env = parseEnv({})
      expect(env.AUTH_RATE_LIMIT_MAX).toBe(20)
      expect(env.AUTH_RATE_LIMIT_WINDOW_MS).toBe(60_000)
    })

    it('reads integers from the environment and refuses zero', () => {
      expect(parseEnv({ AUTH_RATE_LIMIT_MAX: '5' }).AUTH_RATE_LIMIT_MAX).toBe(5)
      expect(refusal({ AUTH_RATE_LIMIT_MAX: '0' })).toMatch(/AUTH_RATE_LIMIT_MAX/)
      expect(refusal({ AUTH_RATE_LIMIT_WINDOW_MS: '1.5' })).toMatch(/AUTH_RATE_LIMIT_WINDOW_MS/)
    })
  })

  describe('write rate limit', () => {
    it('defaults to 300 requests per minute', () => {
      const env = parseEnv({})
      expect(env.WRITE_RATE_LIMIT_MAX).toBe(300)
      expect(env.WRITE_RATE_LIMIT_WINDOW_MS).toBe(60_000)
    })

    it('reads integers from the environment and refuses zero', () => {
      expect(parseEnv({ WRITE_RATE_LIMIT_MAX: '9' }).WRITE_RATE_LIMIT_MAX).toBe(9)
      expect(refusal({ WRITE_RATE_LIMIT_MAX: '0' })).toMatch(/WRITE_RATE_LIMIT_MAX/)
      expect(refusal({ WRITE_RATE_LIMIT_WINDOW_MS: '-1' })).toMatch(/WRITE_RATE_LIMIT_WINDOW_MS/)
    })
  })

  describe('report rate limit', () => {
    it('defaults to 20 requests per 10 minutes, and refuses zero', () => {
      const env = parseEnv({})
      expect(env.REPORT_RATE_LIMIT_MAX).toBe(20)
      expect(env.REPORT_RATE_LIMIT_WINDOW_MS).toBe(600_000)
      expect(refusal({ REPORT_RATE_LIMIT_MAX: '0' })).toMatch(/REPORT_RATE_LIMIT_MAX/)
    })
  })

  describe('email rate limit', () => {
    it('defaults to 5 requests per 10 minutes, and refuses zero', () => {
      const env = parseEnv({})
      expect(env.EMAIL_RATE_LIMIT_MAX).toBe(5)
      expect(env.EMAIL_RATE_LIMIT_WINDOW_MS).toBe(600_000)
      expect(refusal({ EMAIL_RATE_LIMIT_MAX: '0' })).toMatch(/EMAIL_RATE_LIMIT_MAX/)
    })
  })

  describe('emails', () => {
    const email = {
      SMTP_HOST: 'smtp.example.com',
      MAIL_FROM: 'game@example.com',
      CONTACT_EMAIL: 'owner@example.com',
    }

    it('is off when nothing or only empty values are set, and needs no user', () => {
      expect(parseEnv({ SMTP_HOST: '', SMTP_PORT: '', MAIL_FROM: '' })).toMatchObject({
        SMTP_HOST: undefined,
        SMTP_PORT: 587,
        MAIL_FROM: undefined,
      })
      expect(parseEnv({ ...email, SMTP_PORT: '465' })).toMatchObject({ ...email, SMTP_PORT: 465 })
    })

    it('refuses partial settings, and says which one is missing', () => {
      for (const name of Object.keys(email)) {
        expect(refusal({ ...email, [name]: '' })).toMatch(`${name}: must be set to send emails`)
      }
      expect(refusal({ SMTP_USER: 'game', SMTP_PASSWORD: 'secret' })).toMatch(/SMTP_HOST: must be/)
      expect(refusal({ ...email, SMTP_USER: 'game' })).toMatch(/SMTP_PASSWORD: must be set/)
      expect(refusal({ ...email, SMTP_PASSWORD: 'secret' })).toMatch(/SMTP_USER: must be set/)
    })

    it('refuses an address that is not one, or that adds a recipient', () => {
      for (const address of ['nobody', 'a@example.com, b@example.com', 'a@example.com\nBcc: b']) {
        expect(refusal({ ...email, MAIL_FROM: address })).toMatch(/MAIL_FROM/)
      }
    })
  })

  describe('publisher', () => {
    it('reads each line of text, trimmed, and an empty one as not set', () => {
      const env = parseEnv({ LEGAL_NAME: ' Example Games ', LEGAL_ADDRESS: '  ' })
      expect(env.LEGAL_NAME).toBe('Example Games')
      expect(env.LEGAL_ADDRESS).toBeUndefined()
      expect(refusal({ LEGAL_ADDRESS: 'one\ntwo' })).toMatch(/LEGAL_ADDRESS: must be one line/)
      expect(refusal({ LEGAL_EMAIL: 'nobody' })).toMatch(/LEGAL_EMAIL/)
    })
  })

  describe('live update stream', () => {
    it('defaults to 30 openings per minute, 4 streams per player and 1000 per process', () => {
      const env = parseEnv({})
      expect(env.STREAM_RATE_LIMIT_MAX).toBe(30)
      expect(env.STREAM_RATE_LIMIT_WINDOW_MS).toBe(60_000)
      expect(env.STREAM_MAX_PER_PLAYER).toBe(4)
      expect(env.STREAM_MAX_TOTAL).toBe(1000)
      expect(env.STREAM_HEARTBEAT_MS).toBe(25_000)
    })

    it('reads integers from the environment and refuses zero and fractions', () => {
      expect(parseEnv({ STREAM_MAX_PER_PLAYER: '2' }).STREAM_MAX_PER_PLAYER).toBe(2)
      for (const name of [
        'STREAM_RATE_LIMIT_MAX',
        'STREAM_RATE_LIMIT_WINDOW_MS',
        'STREAM_MAX_PER_PLAYER',
        'STREAM_MAX_TOTAL',
        'STREAM_HEARTBEAT_MS',
      ]) {
        for (const value of ['0', '1.5']) {
          expect(refusal({ [name]: value })).toMatch(new RegExp(name))
        }
      }
    })
  })

  describe('world chat', () => {
    it('defaults to 5 messages per 30 seconds and player, kept for 30 days', () => {
      const env = parseEnv({})
      expect(env.CHAT_POST_MAX).toBe(5)
      expect(env.CHAT_POST_WINDOW_SECONDS).toBe(30)
      expect(env.CHAT_MESSAGE_RETENTION_DAYS).toBe(30)
      expect(refusal({ CHAT_POST_MAX: '0' })).toMatch(/CHAT_POST_MAX/)
    })

    it('defaults to bans from one minute to one day, forgotten after a week', () => {
      expect(parseEnv({})).toMatchObject({
        CHAT_BAN_BASE_SECONDS: 60,
        CHAT_BAN_MAX_SECONDS: 86_400,
        CHAT_BAN_FORGET_DAYS: 7,
      })
      expect(refusal({ CHAT_BAN_BASE_SECONDS: '0' })).toMatch(/CHAT_BAN_BASE_SECONDS/)
    })
  })

  describe('store', () => {
    const shop = {
      SHOP_ENABLED: 'true',
      STRIPE_SECRET_KEY: 'sk_test_x',
      STRIPE_WEBHOOK_SECRET: 'whsec_x',
    }
    const seller = {
      SMTP_HOST: 'smtp.example.com',
      MAIL_FROM: 'game@example.com',
      CONTACT_EMAIL: 'owner@example.com',
      LEGAL_NAME: 'Example Games',
      LEGAL_ADDRESS: '1 Example Street, Example Town',
      LEGAL_EMAIL: 'legal@example.com',
      LEGAL_REGISTRATION: '000 000 000',
      LEGAL_HOST: 'Example Hosting',
    }

    it('is off by default, and needs the Stripe secrets when on', () => {
      expect(parseEnv({})).toMatchObject({ SHOP_ENABLED: false, STRIPE_MANAGED_PAYMENTS: true })
      expect(parseEnv(shop).SHOP_ENABLED).toBe(true)
      for (const name of ['STRIPE_SECRET_KEY', 'STRIPE_WEBHOOK_SECRET']) {
        expect(refusal({ ...shop, [name]: '' })).toMatch(`${name}: must be set when SHOP_ENABLED`)
      }
    })

    it('takes test keys outside production only, and live keys in production only', () => {
      const liveKey = { ...shop, STRIPE_SECRET_KEY: 'rk_live_x' }
      expect(refusal(liveKey)).toMatch(/STRIPE_SECRET_KEY: must be a test key/)
      expect(refusal({ ...validProduction, ...shop })).toMatch(
        /STRIPE_SECRET_KEY: must not be a test key in production/,
      )
      expect(parseEnv({ ...validProduction, ...seller, ...liveKey }).SHOP_ENABLED).toBe(true)
    })

    it('opens in production only once the seller is named and can be written to', () => {
      const open = { ...validProduction, ...shop, ...seller, STRIPE_SECRET_KEY: 'sk_live_x' }
      for (const name of Object.keys(seller)) {
        expect(refusal({ ...open, [name]: '' })).toMatch(`- ${name}: must be set`)
      }
      const { STRIPE_SECRET_KEY, STRIPE_WEBHOOK_SECRET } = open
      const unnamed = { ...validProduction, STRIPE_SECRET_KEY, STRIPE_WEBHOOK_SECRET }
      expect(refusal({ ...unnamed, SHOP_ENABLED: 'true' }).match(/^- /gm)).toHaveLength(8)
      expect(parseEnv({ ...unnamed, SHOP_ENABLED: 'false' }).SHOP_ENABLED).toBe(false)
    })

    const privateKey = '-----BEGIN PRIVATE KEY-----\\nMIIB\\nAAAA\\n-----END PRIVATE KEY-----\\n'
    const phoneStores = [
      {
        APPLE_STORE_ENABLED: 'true',
        APPLE_BUNDLE_ID: 'com.example.game',
        APPLE_APP_ID: '1',
        APPLE_ISSUER_ID: 'issuer',
        APPLE_KEY_ID: 'key',
        APPLE_PRIVATE_KEY: privateKey,
      },
      {
        GOOGLE_PLAY_ENABLED: 'true',
        GOOGLE_PLAY_PACKAGE_NAME: 'com.example.game',
        GOOGLE_PLAY_SERVICE_ACCOUNT: 'api@example.com',
        GOOGLE_PLAY_PRIVATE_KEY: privateKey,
        GOOGLE_PLAY_PUSH_ACCOUNT: 'push@example.com',
        GOOGLE_PLAY_PUSH_AUDIENCE: 'game',
      },
    ]

    it('takes the settings of Sign in with Apple together only', () => {
      const settings = {
        APPLE_SIGN_IN_CLIENT_ID: 'com.example.game',
        APPLE_SIGN_IN_TEAM_ID: 'team',
        APPLE_SIGN_IN_KEY_ID: 'key',
        APPLE_SIGN_IN_PRIVATE_KEY: privateKey,
      }
      expect(parseEnv(settings)).toMatchObject({ APPLE_SIGN_IN_TEAM_ID: 'team' })
      for (const name of Object.keys(settings)) {
        expect(refusal({ ...settings, [name]: '' })).toContain(`- ${name}: must be set`)
      }

      const web = { ...settings, APPLE_SIGN_IN_WEB_CLIENT_ID: 'com.example.game.web' }
      const WEB_APP_URL = 'https://beltwork.example'
      expect(parseEnv({ ...web, WEB_APP_URL })).toMatchObject({
        APPLE_SIGN_IN_WEB_CLIENT_ID: 'com.example.game.web',
      })
      expect(refusal(web)).toContain('- WEB_APP_URL: must be set')
      expect(
        refusal({ APPLE_SIGN_IN_WEB_CLIENT_ID: 'com.example.game.web', WEB_APP_URL }).match(
          /^- /gm,
        ),
      ).toHaveLength(4)
    })

    it.each(phoneStores)('opens a phone store with all of its settings only', (store) => {
      expect(parseEnv({})).toMatchObject({ APPLE_STORE_ENABLED: false, GOOGLE_PLAY_ENABLED: false })
      const [flag, ...settings] = Object.keys(store)
      expect(parseEnv(store)).toMatchObject({ [flag]: true })
      for (const name of settings) {
        expect(refusal({ ...store, [flag]: 'false', [name]: '' })).toMatch(`- ${name}: must be set`)
      }
      expect(refusal({ ...validProduction, ...store }).match(/^- /gm)).toHaveLength(8)
      expect(parseEnv({ ...validProduction, ...seller, ...store })).toMatchObject({ [flag]: true })
    })

    it('reads a private key from one line', () => {
      expect(parseEnv(phoneStores[0]).APPLE_PRIVATE_KEY).toBe(
        '-----BEGIN PRIVATE KEY-----\nMIIB\nAAAA\n-----END PRIVATE KEY-----',
      )
      expect(refusal({ ...phoneStores[0], APPLE_PRIVATE_KEY: 'MIIB' })).toMatch(/PKCS #8/)
    })

    it('delivers purchases with test money outside production, unless told otherwise', () => {
      expect(parseEnv({}).STORE_TEST_PURCHASES).toBe(true)
      expect(parseEnv(validProduction).STORE_TEST_PURCHASES).toBe(false)
      const reviewed = { ...validProduction, STORE_TEST_PURCHASES: 'true' }
      expect(parseEnv(reviewed).STORE_TEST_PURCHASES).toBe(true)
    })
  })

  describe('journal retention', () => {
    it('defaults to 90 days and refuses zero', () => {
      expect(parseEnv({}).JOURNAL_RETENTION_DAYS).toBe(90)
      expect(refusal({ JOURNAL_RETENTION_DAYS: '0' })).toMatch(/JOURNAL_RETENTION_DAYS/)
    })
  })

  describe('trade rate limit', () => {
    it('defaults to 120 requests per minute', () => {
      const env = parseEnv({})
      expect(env.TRADE_RATE_LIMIT_MAX).toBe(120)
      expect(env.TRADE_RATE_LIMIT_WINDOW_MS).toBe(60_000)
    })

    it('reads integers from the environment and refuses zero', () => {
      expect(parseEnv({ TRADE_RATE_LIMIT_MAX: '7' }).TRADE_RATE_LIMIT_MAX).toBe(7)
      expect(refusal({ TRADE_RATE_LIMIT_MAX: '0' })).toMatch(/TRADE_RATE_LIMIT_MAX/)
      expect(refusal({ TRADE_RATE_LIMIT_WINDOW_MS: '-1' })).toMatch(/TRADE_RATE_LIMIT_WINDOW_MS/)
    })
  })

  describe('world chat moderation', () => {
    it('is on by default everywhere but in test, with Jev on Runware', () => {
      expect(parseEnv({ NODE_ENV: 'test' }).CHAT_MODERATION_ENABLED).toBe(false)
      for (const source of [{}, validProduction]) {
        expect(parseEnv(source)).toMatchObject({
          CHAT_MODERATION_ENABLED: true,
          CHAT_MODERATION_BASE_URL: 'https://api.runware.ai',
          CHAT_MODERATION_MODEL: 'typesafe:jev@1.16',
          CHAT_MODERATION_THRESHOLD: 0.7,
        })
      }
    })

    it('reads an explicit true or false, and an empty key as no key', () => {
      const env = parseEnv({ CHAT_MODERATION_ENABLED: 'false', CHAT_MODERATION_API_KEY: '' })
      expect(env.CHAT_MODERATION_ENABLED).toBe(false)
      expect(env.CHAT_MODERATION_API_KEY).toBeUndefined()
      expect(
        parseEnv({ NODE_ENV: 'test', CHAT_MODERATION_ENABLED: 'true' }).CHAT_MODERATION_ENABLED,
      ).toBe(true)
    })

    it('refuses a threshold outside 0 to 1', () => {
      for (const threshold of ['0', '1.1', 'high']) {
        expect(refusal({ CHAT_MODERATION_THRESHOLD: threshold })).toMatch(
          /CHAT_MODERATION_THRESHOLD/,
        )
      }
    })
  })

  describe('TRUST_PROXY', () => {
    it('trusts no proxy by default', () => {
      expect(parseEnv({}).TRUST_PROXY).toBe(false)
      expect(parseEnv({ TRUST_PROXY: '' }).TRUST_PROXY).toBe(false)
      expect(parseEnv({ TRUST_PROXY: 'false' }).TRUST_PROXY).toBe(false)
    })

    it('reads true or a list of addresses and ranges', () => {
      expect(parseEnv({ TRUST_PROXY: 'TRUE' }).TRUST_PROXY).toBe(true)
      expect(
        parseEnv({ TRUST_PROXY: '10.0.0.1, 172.16.0.0/12,::1,fd00::/8,loopback' }).TRUST_PROXY,
      ).toEqual(['10.0.0.1', '172.16.0.0/12', '::1', 'fd00::/8', 'loopback'])
    })

    it('refuses a hop count and entries that are not addresses or ranges', () => {
      expect(refusal({ TRUST_PROXY: '0' })).toMatch(/TRUST_PROXY: a hop count is not supported/)
      expect(refusal({ TRUST_PROXY: '2' })).toMatch(/TRUST_PROXY: a hop count is not supported/)
      expect(refusal({ TRUST_PROXY: '10.0.0.1,proxy.internal' })).toMatch(
        /TRUST_PROXY: .*invalid: "proxy.internal"/,
      )
      expect(refusal({ TRUST_PROXY: '10.0.0.0/33' })).toMatch(/TRUST_PROXY/)
      expect(refusal({ TRUST_PROXY: 'yes' })).toMatch(/TRUST_PROXY/)
    })
  })

  describe('RUN_WORKER_IN_PROCESS', () => {
    it('runs the agent in the API process by default in development only', () => {
      expect(parseEnv({}).RUN_WORKER_IN_PROCESS).toBe(true)
      expect(parseEnv({ NODE_ENV: 'test' }).RUN_WORKER_IN_PROCESS).toBe(false)
      expect(parseEnv(validProduction).RUN_WORKER_IN_PROCESS).toBe(false)
      expect(parseEnv({ RUN_WORKER_IN_PROCESS: '' }).RUN_WORKER_IN_PROCESS).toBe(true)
    })

    it('reads an explicit true or false in any environment', () => {
      expect(parseEnv({ RUN_WORKER_IN_PROCESS: 'false' }).RUN_WORKER_IN_PROCESS).toBe(false)
      expect(
        parseEnv({ ...validProduction, RUN_WORKER_IN_PROCESS: ' True ' }).RUN_WORKER_IN_PROCESS,
      ).toBe(true)
    })

    it('refuses a value that is neither true nor false', () => {
      expect(refusal({ RUN_WORKER_IN_PROCESS: '0' })).toMatch(
        /RUN_WORKER_IN_PROCESS: must be true or false/,
      )
      expect(refusal({ RUN_WORKER_IN_PROCESS: 'yes' })).toMatch(/RUN_WORKER_IN_PROCESS/)
    })
  })

  describe('TEST_CLOCK_ENABLED', () => {
    it('is off by default in every environment', () => {
      expect(parseEnv({}).TEST_CLOCK_ENABLED).toBe(false)
      expect(parseEnv({ NODE_ENV: 'test' }).TEST_CLOCK_ENABLED).toBe(false)
      expect(parseEnv(validProduction).TEST_CLOCK_ENABLED).toBe(false)
      expect(parseEnv({ ...validProduction, TEST_CLOCK_ENABLED: 'false' }).TEST_CLOCK_ENABLED).toBe(
        false,
      )
    })

    it('is accepted outside production with the domain event agent in the process', () => {
      expect(parseEnv({ TEST_CLOCK_ENABLED: 'true' }).TEST_CLOCK_ENABLED).toBe(true)
      expect(
        parseEnv({ NODE_ENV: 'test', TEST_CLOCK_ENABLED: 'TRUE', RUN_WORKER_IN_PROCESS: 'true' })
          .TEST_CLOCK_ENABLED,
      ).toBe(true)
    })

    it('is refused in production, even with the agent in the process', () => {
      expect(refusal({ ...validProduction, TEST_CLOCK_ENABLED: 'true' })).toMatch(
        /TEST_CLOCK_ENABLED: must not be true in production/,
      )
      expect(
        refusal({ ...validProduction, TEST_CLOCK_ENABLED: 'true', RUN_WORKER_IN_PROCESS: 'true' }),
      ).toMatch(/TEST_CLOCK_ENABLED: must not be true in production/)
    })

    it('is refused when a separate worker runs the domain event agent', () => {
      expect(refusal({ TEST_CLOCK_ENABLED: 'true', RUN_WORKER_IN_PROCESS: 'false' })).toMatch(
        /TEST_CLOCK_ENABLED: needs RUN_WORKER_IN_PROCESS=true/,
      )
      // In test the agent runs in a separate process by default.
      expect(refusal({ NODE_ENV: 'test', TEST_CLOCK_ENABLED: 'true' })).toMatch(
        /TEST_CLOCK_ENABLED: needs RUN_WORKER_IN_PROCESS=true/,
      )
    })

    it('refuses a value that is neither true nor false', () => {
      expect(refusal({ TEST_CLOCK_ENABLED: '1' })).toMatch(
        /TEST_CLOCK_ENABLED: must be true or false/,
      )
    })
  })

  describe('DOMAIN_EVENTS_POLL_INTERVAL_MS', () => {
    it('defaults to 10 seconds and refuses zero', () => {
      expect(parseEnv({}).DOMAIN_EVENTS_POLL_INTERVAL_MS).toBe(10_000)
      expect(
        parseEnv({ DOMAIN_EVENTS_POLL_INTERVAL_MS: '250' }).DOMAIN_EVENTS_POLL_INTERVAL_MS,
      ).toBe(250)
      expect(refusal({ DOMAIN_EVENTS_POLL_INTERVAL_MS: '0' })).toMatch(
        /DOMAIN_EVENTS_POLL_INTERVAL_MS/,
      )
    })
  })

  describe('LAST_SEEN_THROTTLE_SECONDS', () => {
    it('defaults to five minutes and refuses zero and fractions', () => {
      expect(parseEnv({}).LAST_SEEN_THROTTLE_SECONDS).toBe(300)
      expect(parseEnv({ LAST_SEEN_THROTTLE_SECONDS: '60' }).LAST_SEEN_THROTTLE_SECONDS).toBe(60)
      for (const value of ['0', '1.5']) {
        expect(refusal({ LAST_SEEN_THROTTLE_SECONDS: value })).toMatch(/LAST_SEEN_THROTTLE_SECONDS/)
      }
    })
  })

  describe('AWAY_SUMMARY_MIN_ABSENCE_SECONDS', () => {
    it('defaults to 30 minutes and refuses zero and fractions', () => {
      expect(parseEnv({}).AWAY_SUMMARY_MIN_ABSENCE_SECONDS).toBe(1800)
      expect(
        parseEnv({ AWAY_SUMMARY_MIN_ABSENCE_SECONDS: '3600' }).AWAY_SUMMARY_MIN_ABSENCE_SECONDS,
      ).toBe(3600)
      for (const value of ['0', '1.5']) {
        expect(refusal({ AWAY_SUMMARY_MIN_ABSENCE_SECONDS: value })).toMatch(
          /AWAY_SUMMARY_MIN_ABSENCE_SECONDS/,
        )
      }
    })

    it('must be greater than LAST_SEEN_THROTTLE_SECONDS, in every environment', () => {
      for (const NODE_ENV of ['development', 'test']) {
        expect(
          refusal({
            NODE_ENV,
            AWAY_SUMMARY_MIN_ABSENCE_SECONDS: '300',
            LAST_SEEN_THROTTLE_SECONDS: '300',
          }),
        ).toMatch(
          /AWAY_SUMMARY_MIN_ABSENCE_SECONDS: must be greater than LAST_SEEN_THROTTLE_SECONDS/,
        )
      }
      expect(
        parseEnv({ AWAY_SUMMARY_MIN_ABSENCE_SECONDS: '301', LAST_SEEN_THROTTLE_SECONDS: '300' })
          .AWAY_SUMMARY_MIN_ABSENCE_SECONDS,
      ).toBe(301)
    })
  })

  describe('database timeouts', () => {
    it('keeps the default of an empty variable, accepts 0 for none and refuses a negative', () => {
      expect(parseEnv({ DB_LOCK_TIMEOUT_MS: '' })).toMatchObject({
        DB_STATEMENT_TIMEOUT_MS: 30_000,
        DB_LOCK_TIMEOUT_MS: 10_000,
        DB_IDLE_IN_TRANSACTION_TIMEOUT_MS: 30_000,
        DB_CONNECTION_TIMEOUT_MS: 10_000,
      })
      expect(parseEnv({ DB_LOCK_TIMEOUT_MS: '0' }).DB_LOCK_TIMEOUT_MS).toBe(0)
      expect(refusal({ DB_LOCK_TIMEOUT_MS: '-1' })).toMatch(/DB_LOCK_TIMEOUT_MS/)
    })
  })

  describe('IDEMPOTENCY_KEY_RETENTION_HOURS', () => {
    it('defaults to 24 hours and refuses zero and fractions', () => {
      expect(parseEnv({}).IDEMPOTENCY_KEY_RETENTION_HOURS).toBe(24)
      expect(
        parseEnv({ IDEMPOTENCY_KEY_RETENTION_HOURS: '48' }).IDEMPOTENCY_KEY_RETENTION_HOURS,
      ).toBe(48)
      for (const value of ['0', '1.5']) {
        expect(refusal({ IDEMPOTENCY_KEY_RETENTION_HOURS: value })).toMatch(
          /IDEMPOTENCY_KEY_RETENTION_HOURS/,
        )
      }
    })
  })

  describe('metrics', () => {
    it('leaves the metrics open and the worker without a metrics server by default', () => {
      const env = parseEnv({ NODE_ENV: 'test' })
      expect(env.METRICS_TOKEN).toBeUndefined()
      expect(env.WORKER_METRICS_PORT).toBeUndefined()
      expect(parseEnv({ METRICS_TOKEN: '', WORKER_METRICS_PORT: '' }).METRICS_TOKEN).toBeUndefined()
    })

    it('reads the worker metrics port and refuses one out of range', () => {
      expect(parseEnv({ WORKER_METRICS_PORT: '9464' }).WORKER_METRICS_PORT).toBe(9464)
      expect(refusal({ WORKER_METRICS_PORT: '0' })).toMatch(/WORKER_METRICS_PORT/)
      expect(refusal({ WORKER_METRICS_PORT: '70000' })).toMatch(/WORKER_METRICS_PORT/)
      expect(refusal({ WORKER_METRICS_PORT: 'metrics' })).toMatch(/WORKER_METRICS_PORT/)
    })
  })
})
