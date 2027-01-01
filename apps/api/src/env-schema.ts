import { z } from 'zod'

/** Public, so it is refused in production. */
export const DEVELOPMENT_SESSION_COOKIE_SECRET = 'dev-change-me-session-secret'

export const MIN_PRODUCTION_SESSION_COOKIE_SECRET_LENGTH = 32

export const MIN_PRODUCTION_METRICS_TOKEN_LENGTH = 32

/** `NAME=` in a `.env` file counts as not set. */
const emptyAsUnset = (value: unknown) => (value === '' ? undefined : value)

const STRIPE_TEST_KEY = /^(sk|rk)_test_/

/** Names that `proxy-addr` accepts in place of an address. */
const PROXY_ADDRESS_PRESETS = ['loopback', 'linklocal', 'uniquelocal'] as const

/** An IP address, a CIDR range or a preset name. */
const trustedProxySchema = z.union([
  z.ipv4(),
  z.ipv6(),
  z.cidrv4(),
  z.cidrv6(),
  z.enum(PROXY_ADDRESS_PRESETS),
])

/**
 * `TRUST_PROXY`: which hops may set `X-Forwarded-For`, so that `request.ip` (the rate-limit key) is
 * the client and not the proxy.
 *
 * - Not set, empty or `false`: trust no proxy.
 * - `true`: trust every hop. Only safe when the API can be reached only through the proxy.
 * - A list of addresses, CIDR ranges or preset names: trust those hops.
 * - A hop count is refused: since 5.12 Fastify ignores one and trusts no proxy.
 */
const trustProxySchema = z.preprocess(
  emptyAsUnset,
  z
    .string()
    .optional()
    .transform((value, context): boolean | string[] => {
      const trimmed = value?.trim().toLowerCase() ?? 'false'
      if (trimmed === 'false') {
        return false
      }
      if (trimmed === 'true') {
        return true
      }
      if (/^\d+$/.test(trimmed)) {
        context.addIssue({
          code: 'custom',
          message:
            'a hop count is not supported (Fastify trusts no proxy for one): list the proxy addresses or ranges instead',
        })
        return z.NEVER
      }
      const entries = trimmed.split(',').map((entry) => entry.trim())
      const invalid = entries.filter((entry) => !trustedProxySchema.safeParse(entry).success)
      if (invalid.length > 0) {
        context.addIssue({
          code: 'custom',
          message: `must be true, false, or a comma-separated list of IP addresses, CIDR ranges or ${PROXY_ADDRESS_PRESETS.join(', ')}; invalid: ${invalid.map((entry) => JSON.stringify(entry)).join(', ')}`,
        })
        return z.NEVER
      }
      return entries
    }),
)

/**
 * Any other value but an empty one is refused, rather than read as `true` the way
 * `Boolean("false")` would.
 */
const booleanFlagSchema = z.preprocess(
  (value) => (typeof value === 'string' ? emptyAsUnset(value.trim().toLowerCase()) : value),
  z.enum(['true', 'false'], { error: 'must be true or false' }).optional(),
)

/** One line of text that the emails or the legal pages show. */
const textSettingSchema = z.preprocess(
  (value) => (typeof value === 'string' ? emptyAsUnset(value.trim()) : value),
  z
    .string()
    .max(500)
    .regex(/^\P{Cc}*$/u, 'must be one line of text')
    .optional(),
)

const emailSettingSchema = z.preprocess(emptyAsUnset, z.email().optional())

/** A PEM key on one line, with `\n` for its line ends. */
const privateKeySchema = z.preprocess(
  emptyAsUnset,
  z
    .string()
    .transform((value) => value.replaceAll('\\n', '\n').trim())
    .refine(
      (value) => /^-----BEGIN PRIVATE KEY-----\n[^-]+\n-----END PRIVATE KEY-----$/.test(value),
      {
        error: 'must be a PKCS #8 key in PEM format, on one line with \\n for its line ends',
      },
    )
    .optional(),
)

const APPLE_SIGN_IN_SETTINGS = [
  'APPLE_SIGN_IN_CLIENT_ID',
  'APPLE_SIGN_IN_TEAM_ID',
  'APPLE_SIGN_IN_KEY_ID',
  'APPLE_SIGN_IN_PRIVATE_KEY',
] as const

/** What each phone store needs, all together. */
const APP_STORE_SETTINGS = {
  APPLE_STORE_ENABLED: [
    'APPLE_BUNDLE_ID',
    'APPLE_APP_ID',
    'APPLE_ISSUER_ID',
    'APPLE_KEY_ID',
    'APPLE_PRIVATE_KEY',
  ],
  GOOGLE_PLAY_ENABLED: [
    'GOOGLE_PLAY_PACKAGE_NAME',
    'GOOGLE_PLAY_SERVICE_ACCOUNT',
    'GOOGLE_PLAY_PRIVATE_KEY',
    'GOOGLE_PLAY_PUSH_ACCOUNT',
    'GOOGLE_PLAY_PUSH_AUDIENCE',
  ],
} as const

/** Emails are sent once all of them are set. */
const REQUIRED_EMAIL_SETTINGS = ['SMTP_HOST', 'MAIL_FROM', 'CONTACT_EMAIL'] as const

/** What the store needs of its seller, besides a way to be written to. */
const REQUIRED_SELLER_SETTINGS = [
  'LEGAL_NAME',
  'LEGAL_ADDRESS',
  'LEGAL_EMAIL',
  'LEGAL_REGISTRATION',
  'LEGAL_HOST',
] as const

/** A database timeout in milliseconds. `0` turns it off, as in PostgreSQL. */
const databaseTimeoutSchema = (defaultMs: number) =>
  z.preprocess(emptyAsUnset, z.coerce.number().int().nonnegative().default(defaultMs))

/** `true` by default in development only. */
function runsWorkerInProcess(values: {
  RUN_WORKER_IN_PROCESS?: 'true' | 'false'
  NODE_ENV: 'development' | 'test' | 'production'
}): boolean {
  return values.RUN_WORKER_IN_PROCESS === undefined
    ? values.NODE_ENV === 'development'
    : values.RUN_WORKER_IN_PROCESS === 'true'
}

/** `true` by default in every environment but `test`. */
function moderatesChat(values: {
  CHAT_MODERATION_ENABLED?: 'true' | 'false'
  NODE_ENV: 'development' | 'test' | 'production'
}): boolean {
  return values.CHAT_MODERATION_ENABLED === undefined
    ? values.NODE_ENV !== 'test'
    : values.CHAT_MODERATION_ENABLED === 'true'
}

/**
 * The environment of the API, the worker and the scripts. Outside production every variable has a
 * default for local development. Production refuses to start with a default or short secret,
 * without `METRICS_TOKEN` or `WEB_APP_URL`, with `TEST_CLOCK_ENABLED`, or with a store that does not
 * say who sells.
 */
const envSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: z.coerce.number().default(3000),
    DATABASE_URL: z.string().default('postgresql://postgres:postgres@localhost:5433/beltwork'),
    DATABASE_URL_TEST: z
      .string()
      .default('postgresql://postgres:postgres@localhost:5433/beltwork_test'),
    /** Longest a statement of the shared pool may run, its waits for locks included. */
    DB_STATEMENT_TIMEOUT_MS: databaseTimeoutSchema(30_000),
    /** Longest a statement may wait for one lock. Keep it under `DB_STATEMENT_TIMEOUT_MS`. */
    DB_LOCK_TIMEOUT_MS: databaseTimeoutSchema(10_000),
    /** Longest a transaction may stay idle, holding its locks, before PostgreSQL ends it. */
    DB_IDLE_IN_TRANSACTION_TIMEOUT_MS: databaseTimeoutSchema(30_000),
    /** Longest a query may wait for a connection: a free one of the pool, or a new one. */
    DB_CONNECTION_TIMEOUT_MS: databaseTimeoutSchema(10_000),
    SESSION_COOKIE_SECRET: z.string().default(DEVELOPMENT_SESSION_COOKIE_SECRET),
    SESSION_COOKIE_NAME: z.string().default('beltwork_session'),
    /** The only origin CORS allows in production. A path or trailing slash is dropped. */
    WEB_APP_URL: z.preprocess(
      emptyAsUnset,
      z
        .url({ protocol: /^https?$/ })
        .transform((url) => new URL(url).origin)
        .optional(),
    ),
    AUTH_RATE_LIMIT_MAX: z.coerce.number().int().positive().default(20),
    AUTH_RATE_LIMIT_WINDOW_MS: z.coerce.number().int().positive().default(60_000),
    TRADE_RATE_LIMIT_MAX: z.coerce.number().int().positive().default(120),
    TRADE_RATE_LIMIT_WINDOW_MS: z.coerce.number().int().positive().default(60_000),
    WRITE_RATE_LIMIT_MAX: z.coerce.number().int().positive().default(300),
    WRITE_RATE_LIMIT_WINDOW_MS: z.coerce.number().int().positive().default(60_000),
    /** For the routes that send an email. */
    EMAIL_RATE_LIMIT_MAX: z.coerce.number().int().positive().default(5),
    EMAIL_RATE_LIMIT_WINDOW_MS: z.coerce.number().int().positive().default(600_000),
    /** For the reports of chat messages. */
    REPORT_RATE_LIMIT_MAX: z.coerce.number().int().positive().default(20),
    REPORT_RATE_LIMIT_WINDOW_MS: z.coerce.number().int().positive().default(600_000),
    /** Openings of `GET /v1/stream` per client and window. */
    STREAM_RATE_LIMIT_MAX: z.coerce.number().int().positive().default(30),
    STREAM_RATE_LIMIT_WINDOW_MS: z.coerce.number().int().positive().default(60_000),
    /**
     * One per visible tab. A further opening answers `429 stream_limit_reached`, and that tab
     * polls.
     */
    STREAM_MAX_PER_PLAYER: z.coerce.number().int().positive().default(4),
    /** Over all players of one API process. */
    STREAM_MAX_TOTAL: z.coerce.number().int().positive().default(1000),
    /**
     * A heartbeat keeps proxies from closing an idle connection, and closes a stream whose session
     * ended.
     */
    STREAM_HEARTBEAT_MS: z.coerce.number().int().positive().default(25_000),
    /** Per player within `CHAT_POST_WINDOW_SECONDS`, whether the messages are posted or refused. */
    CHAT_POST_MAX: z.coerce.number().int().positive().default(5),
    CHAT_POST_WINDOW_SECONDS: z.coerce.number().int().positive().default(30),
    /** The first ban from posting. Each further one doubles it, up to `CHAT_BAN_MAX_SECONDS`. */
    CHAT_BAN_BASE_SECONDS: z.coerce.number().int().positive().default(60),
    CHAT_BAN_MAX_SECONDS: z.coerce.number().int().positive().default(86_400),
    /** Days after the end of a player's last ban when the next one starts at the base again. */
    CHAT_BAN_FORGET_DAYS: z.coerce.number().int().positive().default(7),
    CHAT_MESSAGE_RETENTION_DAYS: z.coerce.number().int().positive().default(30),
    /** The link of its email works as long, and longer while the reported player is suspended. */
    CHAT_REPORT_RETENTION_DAYS: z.coerce.number().int().positive().default(365),
    /**
     * Older entries are deleted, except those that complete an objective.
     */
    JOURNAL_RETENTION_DAYS: z.coerce.number().int().positive().default(90),
    /**
     * Whether Jev, TypeSafe's decision model, checks each chat message before it is stored. Off by
     * default in test, where no request may leave the machine. When it is on without a
     * `CHAT_MODERATION_API_KEY`, no chat message can be posted.
     */
    CHAT_MODERATION_ENABLED: booleanFlagSchema,
    CHAT_MODERATION_API_KEY: z.preprocess(emptyAsUnset, z.string().optional()),
    /** The root of the API that serves Jev, without `/v1/systemone`. */
    CHAT_MODERATION_BASE_URL: z.preprocess(
      emptyAsUnset,
      z.url({ protocol: /^https?$/ }).default('https://api.runware.ai'),
    ),
    CHAT_MODERATION_MODEL: z.preprocess(emptyAsUnset, z.string().default('typesafe:jev@1.16')),
    /**
     * The probability from which a problem that Jev sees refuses a message. Lower refuses more
     * messages, harmless ones included.
     */
    CHAT_MODERATION_THRESHOLD: z.preprocess(
      emptyAsUnset,
      z.coerce.number().gt(0).max(1).default(0.7),
    ),
    /** Whether the store sells deals for real money. It needs the two Stripe secrets. */
    SHOP_ENABLED: booleanFlagSchema,
    /** `sk_test_...` of a sandbox everywhere but in production. */
    STRIPE_SECRET_KEY: z.preprocess(emptyAsUnset, z.string().optional()),
    /** Of the webhook endpoint `/v1/shop/webhook/stripe`, `whsec_...`. */
    STRIPE_WEBHOOK_SECRET: z.preprocess(emptyAsUnset, z.string().optional()),
    /** Whether Stripe is the seller and handles the taxes. `true` by default. */
    STRIPE_MANAGED_PAYMENTS: booleanFlagSchema,
    /** Whether the iPhone app sells through Apple. It needs every `APPLE_*` setting. */
    APPLE_STORE_ENABLED: booleanFlagSchema,
    APPLE_BUNDLE_ID: z.preprocess(emptyAsUnset, z.string().optional()),
    /** The app's numeric id in App Store Connect. */
    APPLE_APP_ID: z.preprocess(emptyAsUnset, z.coerce.number().int().positive().optional()),
    /** Of the In-App Purchase key of App Store Connect. */
    APPLE_ISSUER_ID: z.preprocess(emptyAsUnset, z.string().optional()),
    APPLE_KEY_ID: z.preprocess(emptyAsUnset, z.string().optional()),
    APPLE_PRIVATE_KEY: privateKeySchema,
    /** Whether the Android app sells through Google Play. It needs every `GOOGLE_PLAY_*` setting. */
    GOOGLE_PLAY_ENABLED: booleanFlagSchema,
    GOOGLE_PLAY_PACKAGE_NAME: z.preprocess(emptyAsUnset, z.string().optional()),
    /** The service account that reads purchases through the Google Play Developer API. */
    GOOGLE_PLAY_SERVICE_ACCOUNT: emailSettingSchema,
    GOOGLE_PLAY_PRIVATE_KEY: privateKeySchema,
    /** The service account and the audience of the Pub/Sub push subscription. */
    GOOGLE_PLAY_PUSH_ACCOUNT: emailSettingSchema,
    GOOGLE_PLAY_PUSH_AUDIENCE: z.preprocess(emptyAsUnset, z.string().optional()),
    /**
     * The oldest build of the phone apps that may still play. An older one asks its player to
     * update.
     */
    MIN_APP_BUILD: z.preprocess(emptyAsUnset, z.coerce.number().int().nonnegative().default(0)),
    /**
     * Whether purchases with the test money of Apple and Google are delivered. By default everywhere
     * but in production. Apple's reviewers buy with test money, also from the production server.
     */
    STORE_TEST_PURCHASES: booleanFlagSchema,
    /**
     * The server that sends the emails. Without it, the contact form and the
     * password reset are off.
     */
    SMTP_HOST: z.preprocess(emptyAsUnset, z.string().optional()),
    /** 465 is TLS from the start. Any other port starts plain, and production then requires TLS. */
    SMTP_PORT: z.preprocess(emptyAsUnset, z.coerce.number().int().min(1).max(65_535).default(587)),
    SMTP_USER: z.preprocess(emptyAsUnset, z.string().optional()),
    SMTP_PASSWORD: z.preprocess(emptyAsUnset, z.string().optional()),
    /** The address that the emails come from. */
    MAIL_FROM: emailSettingSchema,
    /** Receives the messages of the contact form. */
    CONTACT_EMAIL: emailSettingSchema,
    /** Who publishes the game, for the legal pages (`GET /v1/site`). */
    LEGAL_NAME: textSettingSchema,
    LEGAL_ADDRESS: textSettingSchema,
    LEGAL_PHONE: textSettingSchema,
    LEGAL_EMAIL: emailSettingSchema,
    /** The company number, SIREN in France. */
    LEGAL_REGISTRATION: textSettingSchema,
    LEGAL_VAT_NUMBER: textSettingSchema,
    /** The name, address and phone number of the company that hosts the server. */
    LEGAL_HOST: textSettingSchema,
    /** The name, address and website of the consumer mediator. Without it no page mentions one. */
    LEGAL_MEDIATOR: textSettingSchema,
    /** See `trustProxySchema`. */
    TRUST_PROXY: trustProxySchema,
    /** The client ids that an ID token may be for, separated by commas: the web's, and the apps' if they have others. */
    GOOGLE_CLIENT_ID: z.string().default(''),
    GOOGLE_ALLOWED_ISSUERS: z.string().default('accounts.google.com,https://accounts.google.com'),
    /** Sign in with Apple in the iPhone app: its bundle id, the team, and a key made for it. */
    APPLE_SIGN_IN_CLIENT_ID: z.preprocess(emptyAsUnset, z.string().optional()),
    APPLE_SIGN_IN_TEAM_ID: z.preprocess(emptyAsUnset, z.string().optional()),
    APPLE_SIGN_IN_KEY_ID: z.preprocess(emptyAsUnset, z.string().optional()),
    APPLE_SIGN_IN_PRIVATE_KEY: privateKeySchema,
    /** Of the website: a Services ID of the same team. Without it, only the app signs in with Apple. */
    APPLE_SIGN_IN_WEB_CLIENT_ID: z.preprocess(emptyAsUnset, z.string().optional()),
    /** The repository's `gameconfig/` by default. */
    GAME_CONFIG_DIR: z.string().min(1).optional(),
    /**
     * Whether the API process also runs the domain event agent. On by default in development only,
     * where no separate worker runs.
     */
    RUN_WORKER_IN_PROCESS: booleanFlagSchema,
    /**
     * Lets `POST /v1/test/clock/advance` move the clock, for the end-to-end tests. It requires
     * `RUN_WORKER_IN_PROCESS`, since the offset lives in the memory of one process, which a
     * separate worker would not see.
     */
    TEST_CLOCK_ENABLED: booleanFlagSchema,
    /** How often the agent looks for events due within its next 10-second window. */
    DOMAIN_EVENTS_POLL_INTERVAL_MS: z.coerce.number().int().positive().default(10_000),
    /** A key sent again within this time replays the response. */
    IDEMPOTENCY_KEY_RETENTION_HOURS: z.coerce.number().int().positive().default(24),
    /**
     * The least time between two writes of a player's `last_seen_at`. The first connection of every
     * UTC day is always recorded (ADR-0011, section 5).
     */
    LAST_SEEN_THROTTLE_SECONDS: z.coerce.number().int().positive().default(300),
    /**
     * The gap since `last_seen_at` that counts as an absence. It must be greater than
     * `LAST_SEEN_THROTTLE_SECONDS`: a smaller value would take a player who never left for one who
     * came back.
     */
    AWAY_SUMMARY_MIN_ABSENCE_SECONDS: z.coerce.number().int().positive().default(1800),
    /** The bearer token of `GET /metrics`. Unset, the metrics are open. Required in production. */
    METRICS_TOKEN: z.preprocess(emptyAsUnset, z.string().optional()),
    /** Unset, the worker serves no metrics. The API ignores it. */
    WORKER_METRICS_PORT: z.preprocess(
      emptyAsUnset,
      z.coerce.number().int().min(1).max(65_535).optional(),
    ),
    /**
     * `openai_compatible` is the chat completions API that OpenAI, Ollama, vLLM and most local
     * servers offer. Only the bots process reads the `BOTS_*` variables.
     */
    BOTS_LLM_PROVIDER: z.enum(['anthropic', 'openai_compatible']).default('anthropic'),
    /** Such as `claude-haiku-5-5`. Unset, the bots play their default strategy and do not chat. */
    BOTS_LLM_MODEL: z.preprocess(emptyAsUnset, z.string().optional()),
    /**
     * Such as `http://localhost:11434/v1`. Unset, the provider's own. `openai_compatible` requires
     * it once a model is set.
     */
    BOTS_LLM_BASE_URL: z.preprocess(emptyAsUnset, z.url({ protocol: /^https?$/ }).optional()),
    /** A local server usually needs none. */
    BOTS_LLM_API_KEY: z.preprocess(emptyAsUnset, z.string().optional()),
    /**
     * `openai_compatible` sends it as `reasoning_effort`. Unset, it sends none, for servers that do
     * not know the field. `anthropic` always asks for low effort.
     */
    BOTS_LLM_REASONING_EFFORT: z.preprocess(
      emptyAsUnset,
      z.enum(['none', 'minimal', 'low', 'medium', 'high']).optional(),
    ),
    /** For one call to the model. */
    BOTS_LLM_TIMEOUT_MS: z.coerce.number().int().positive().default(60_000),
    /**
     * The operator console of the bots process and its `/metrics`. Unset, there is none. Never
     * publish it: it names the accounts that are bots.
     */
    BOTS_CONSOLE_PORT: z.preprocess(
      emptyAsUnset,
      z.coerce.number().int().min(1).max(65_535).optional(),
    ),
    /** HTTP Basic, any user name. The console does not start without it. */
    BOTS_CONSOLE_TOKEN: z.preprocess(emptyAsUnset, z.string().min(16).optional()),
  })
  .superRefine((values, context) => {
    if (values.AWAY_SUMMARY_MIN_ABSENCE_SECONDS <= values.LAST_SEEN_THROTTLE_SECONDS) {
      context.addIssue({
        code: 'custom',
        path: ['AWAY_SUMMARY_MIN_ABSENCE_SECONDS'],
        message: 'must be greater than LAST_SEEN_THROTTLE_SECONDS',
      })
    }

    if (
      values.BOTS_LLM_PROVIDER === 'openai_compatible' &&
      values.BOTS_LLM_MODEL !== undefined &&
      values.BOTS_LLM_BASE_URL === undefined
    ) {
      context.addIssue({
        code: 'custom',
        path: ['BOTS_LLM_BASE_URL'],
        message: 'must be set when BOTS_LLM_PROVIDER is openai_compatible',
      })
    }

    if (values.BOTS_CONSOLE_PORT !== undefined && values.BOTS_CONSOLE_TOKEN === undefined) {
      context.addIssue({
        code: 'custom',
        path: ['BOTS_CONSOLE_TOKEN'],
        message: 'must be set when BOTS_CONSOLE_PORT is: the console names the bot accounts',
      })
    }

    if (values.SHOP_ENABLED === 'true') {
      for (const name of ['STRIPE_SECRET_KEY', 'STRIPE_WEBHOOK_SECRET'] as const) {
        if (values[name] === undefined) {
          context.addIssue({
            code: 'custom',
            path: [name],
            message: 'must be set when SHOP_ENABLED is true',
          })
        }
      }
    }
    for (const flag of ['APPLE_STORE_ENABLED', 'GOOGLE_PLAY_ENABLED'] as const) {
      const settings: readonly (keyof typeof values)[] = APP_STORE_SETTINGS[flag]
      const isUsed = values[flag] === 'true' || settings.some((name) => values[name] !== undefined)
      for (const name of settings) {
        if (isUsed && values[name] === undefined) {
          context.addIssue({
            code: 'custom',
            path: [name],
            message: `must be set: ${settings.join(', ')} go together, and ${flag} needs them`,
          })
        }
      }
    }
    const hasAppleWebSignIn = values.APPLE_SIGN_IN_WEB_CLIENT_ID !== undefined
    if (hasAppleWebSignIn || APPLE_SIGN_IN_SETTINGS.some((name) => values[name] !== undefined)) {
      for (const name of APPLE_SIGN_IN_SETTINGS) {
        if (values[name] === undefined) {
          context.addIssue({
            code: 'custom',
            path: [name],
            message: `must be set: ${APPLE_SIGN_IN_SETTINGS.join(', ')} go together`,
          })
        }
      }
    }
    if (hasAppleWebSignIn && values.WEB_APP_URL === undefined) {
      context.addIssue({
        code: 'custom',
        path: ['WEB_APP_URL'],
        message: 'must be set with APPLE_SIGN_IN_WEB_CLIENT_ID: Apple returns to it',
      })
    }
    if (values.STRIPE_SECRET_KEY !== undefined) {
      const isTestKey = STRIPE_TEST_KEY.test(values.STRIPE_SECRET_KEY)
      if (isTestKey === (values.NODE_ENV === 'production')) {
        context.addIssue({
          code: 'custom',
          path: ['STRIPE_SECRET_KEY'],
          message: isTestKey
            ? 'must not be a test key in production: anyone could buy with a test card'
            : 'must be a test key outside production: a live key charges real cards',
        })
      }
    }

    const hasEmailSetting = [
      ...REQUIRED_EMAIL_SETTINGS,
      'SMTP_USER' as const,
      'SMTP_PASSWORD' as const,
    ].some((name) => values[name] !== undefined)
    if (hasEmailSetting) {
      for (const name of REQUIRED_EMAIL_SETTINGS) {
        if (values[name] === undefined) {
          context.addIssue({
            code: 'custom',
            path: [name],
            message: `must be set to send emails: ${REQUIRED_EMAIL_SETTINGS.join(', ')} go together`,
          })
        }
      }
    }
    if ((values.SMTP_USER === undefined) !== (values.SMTP_PASSWORD === undefined)) {
      context.addIssue({
        code: 'custom',
        path: [values.SMTP_USER === undefined ? 'SMTP_USER' : 'SMTP_PASSWORD'],
        message: 'must be set: SMTP_USER and SMTP_PASSWORD go together',
      })
    }

    if (values.TEST_CLOCK_ENABLED === 'true') {
      if (values.NODE_ENV === 'production') {
        context.addIssue({
          code: 'custom',
          path: ['TEST_CLOCK_ENABLED'],
          message: 'must not be true in production: anyone could move the game clock',
        })
      } else if (!runsWorkerInProcess(values)) {
        context.addIssue({
          code: 'custom',
          path: ['TEST_CLOCK_ENABLED'],
          message:
            'needs RUN_WORKER_IN_PROCESS=true: the clock offset lives in one process, which must also run the domain event agent',
        })
      }
    }

    if (values.NODE_ENV !== 'production') {
      return
    }

    if (values.SESSION_COOKIE_SECRET === DEVELOPMENT_SESSION_COOKIE_SECRET) {
      context.addIssue({
        code: 'custom',
        path: ['SESSION_COOKIE_SECRET'],
        message: 'must be set in production: the default secret is public',
      })
    } else if (values.SESSION_COOKIE_SECRET.length < MIN_PRODUCTION_SESSION_COOKIE_SECRET_LENGTH) {
      context.addIssue({
        code: 'custom',
        path: ['SESSION_COOKIE_SECRET'],
        message: `must be at least ${MIN_PRODUCTION_SESSION_COOKIE_SECRET_LENGTH} characters in production`,
      })
    }

    if (values.METRICS_TOKEN === undefined) {
      context.addIssue({
        code: 'custom',
        path: ['METRICS_TOKEN'],
        message: 'must be set in production: without it anyone could read the metrics',
      })
    } else if (values.METRICS_TOKEN.length < MIN_PRODUCTION_METRICS_TOKEN_LENGTH) {
      context.addIssue({
        code: 'custom',
        path: ['METRICS_TOKEN'],
        message: `must be at least ${MIN_PRODUCTION_METRICS_TOKEN_LENGTH} characters in production`,
      })
    }

    if (values.WEB_APP_URL === undefined) {
      context.addIssue({
        code: 'custom',
        path: ['WEB_APP_URL'],
        message: 'must be set in production: it is the only origin CORS allows',
      })
    }

    const isSelling = [
      values.SHOP_ENABLED,
      values.APPLE_STORE_ENABLED,
      values.GOOGLE_PLAY_ENABLED,
    ].includes('true')
    if (isSelling) {
      // A partial email setting is already refused above.
      const missing = [
        ...(hasEmailSetting ? [] : REQUIRED_EMAIL_SETTINGS),
        ...REQUIRED_SELLER_SETTINGS.filter((name) => values[name] === undefined),
      ]
      for (const name of missing) {
        context.addIssue({
          code: 'custom',
          path: [name],
          message:
            'must be set in production when a store is on: a seller must say who they are and answer buyers',
        })
      }
    }
  })
  .transform(
    ({
      RUN_WORKER_IN_PROCESS,
      TEST_CLOCK_ENABLED,
      CHAT_MODERATION_ENABLED,
      SHOP_ENABLED,
      APPLE_STORE_ENABLED,
      GOOGLE_PLAY_ENABLED,
      STORE_TEST_PURCHASES,
      STRIPE_MANAGED_PAYMENTS,
      ...values
    }) => ({
      ...values,
      SHOP_ENABLED: SHOP_ENABLED === 'true',
      APPLE_STORE_ENABLED: APPLE_STORE_ENABLED === 'true',
      GOOGLE_PLAY_ENABLED: GOOGLE_PLAY_ENABLED === 'true',
      STORE_TEST_PURCHASES:
        STORE_TEST_PURCHASES === undefined
          ? values.NODE_ENV !== 'production'
          : STORE_TEST_PURCHASES === 'true',
      STRIPE_MANAGED_PAYMENTS: STRIPE_MANAGED_PAYMENTS !== 'false',
      CHAT_MODERATION_ENABLED: moderatesChat({
        CHAT_MODERATION_ENABLED,
        NODE_ENV: values.NODE_ENV,
      }),
      RUN_WORKER_IN_PROCESS: runsWorkerInProcess({
        RUN_WORKER_IN_PROCESS,
        NODE_ENV: values.NODE_ENV,
      }),
      TEST_CLOCK_ENABLED: TEST_CLOCK_ENABLED === 'true',
    }),
  )

export type Env = z.output<typeof envSchema>

/** The message lists every issue as `NAME: problem`. */
export class EnvConfigError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'EnvConfigError'
  }
}

export function parseEnv(source: Record<string, string | undefined>): Env {
  const result = envSchema.safeParse(source)
  if (!result.success) {
    const issues = result.error.issues.map((issue) => `- ${issue.path.join('.')}: ${issue.message}`)
    throw new EnvConfigError(`Invalid environment:\n${issues.join('\n')}`)
  }
  return result.data
}

export function activeDatabaseUrl(
  env: Pick<Env, 'NODE_ENV' | 'DATABASE_URL' | 'DATABASE_URL_TEST'>,
): string {
  return env.NODE_ENV === 'test' ? env.DATABASE_URL_TEST : env.DATABASE_URL
}
