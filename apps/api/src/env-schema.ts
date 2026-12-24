import { z } from 'zod'

/**
 * Session cookie secret used when `SESSION_COOKIE_SECRET` is not set. It is public (it is in this
 * file), so it is accepted outside production only.
 */
export const DEVELOPMENT_SESSION_COOKIE_SECRET = 'dev-change-me-session-secret'

/** Shortest `SESSION_COOKIE_SECRET` accepted in production. */
export const MIN_PRODUCTION_SESSION_COOKIE_SECRET_LENGTH = 32

/** Shortest `METRICS_TOKEN` accepted in production. */
export const MIN_PRODUCTION_METRICS_TOKEN_LENGTH = 32

/** An empty variable (`NAME=` in a `.env` file) counts as not set. */
const emptyAsUnset = (value: unknown) => (value === '' ? undefined : value)

/**
 * Address names that `proxy-addr` (Fastify's `trustProxy`) accepts in place of an address:
 * `loopback`, `linklocal` and `uniquelocal`.
 */
const PROXY_ADDRESS_PRESETS = ['loopback', 'linklocal', 'uniquelocal'] as const

/** One trusted proxy: an IP address, a CIDR range or a `proxy-addr` preset name. */
const trustedProxySchema = z.union([
  z.ipv4(),
  z.ipv6(),
  z.cidrv4(),
  z.cidrv6(),
  z.enum(PROXY_ADDRESS_PRESETS),
])

/**
 * `TRUST_PROXY`, the `trustProxy` option of Fastify: which hops in front of the API may set
 * `X-Forwarded-For`, so `request.ip` (the rate-limit key) is the client and not the proxy.
 *
 * - Not set, empty or `false`: `false`, trust no proxy. `request.ip` is the socket address.
 * - `true`: trust every hop. Only safe when the API cannot be reached except through the proxy.
 * - A hop count is refused: since 5.12 Fastify ignores one and trusts no proxy, so the setting
 *   would silently do nothing. Name the proxy's addresses instead.
 * - A comma-separated list of IP addresses, CIDR ranges or `loopback`, `linklocal`,
 *   `uniquelocal`: trust the hops at those addresses.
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
 * A boolean variable: `true` or `false`, in any case. Not set or empty gives `undefined`, so the
 * caller picks the default. Anything else is refused, rather than read as `true` the way
 * `Boolean("false")` would.
 */
const booleanFlagSchema = z.preprocess(
  (value) => (typeof value === 'string' ? emptyAsUnset(value.trim().toLowerCase()) : value),
  z.enum(['true', 'false'], { error: 'must be true or false' }).optional(),
)

/** A database timeout in milliseconds. `0` turns it off, as in PostgreSQL. */
const databaseTimeoutSchema = (defaultMs: number) =>
  z.preprocess(emptyAsUnset, z.coerce.number().int().nonnegative().default(defaultMs))

/**
 * Whether the API process runs the domain event agent: `RUN_WORKER_IN_PROCESS` when it is set,
 * otherwise `true` in development only.
 *
 * @param values The raw flag (`undefined` when not set) and `NODE_ENV`.
 * @returns The resolved flag.
 */
function runsWorkerInProcess(values: {
  RUN_WORKER_IN_PROCESS?: 'true' | 'false'
  NODE_ENV: 'development' | 'test' | 'production'
}): boolean {
  return values.RUN_WORKER_IN_PROCESS === undefined
    ? values.NODE_ENV === 'development'
    : values.RUN_WORKER_IN_PROCESS === 'true'
}

/**
 * Whether the messages players post to the world chat are checked: `CHAT_MODERATION_ENABLED` when
 * it is set, otherwise `true` in every environment but `test`.
 *
 * @param values The raw flag (`undefined` when not set) and `NODE_ENV`.
 * @returns The resolved flag.
 */
function moderatesChat(values: {
  CHAT_MODERATION_ENABLED?: 'true' | 'false'
  NODE_ENV: 'development' | 'test' | 'production'
}): boolean {
  return values.CHAT_MODERATION_ENABLED === undefined
    ? values.NODE_ENV !== 'test'
    : values.CHAT_MODERATION_ENABLED === 'true'
}

/**
 * Environment schema for API process configuration, shared by the API, the worker
 * (`src/worker.ts`) and the command-line scripts.
 *
 * Outside production every variable has a default that suits local development: the default
 * session secret, open metrics, and CORS that reflects any origin. In production the process
 * refuses to start with the default (or a short) session secret, without a `METRICS_TOKEN` of at
 * least 32 characters, without `WEB_APP_URL`, the only origin CORS then allows, or with
 * `TEST_CLOCK_ENABLED`.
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
    /**
     * Origin of the web app, such as `https://beltwork.example`: the only origin CORS allows in
     * production. A path or trailing slash is dropped. Optional outside production, where CORS
     * reflects any origin.
     */
    WEB_APP_URL: z.preprocess(
      emptyAsUnset,
      z
        .url({ protocol: /^https?$/ })
        .transform((url) => new URL(url).origin)
        .optional(),
    ),
    /** Requests one client (IP address) may send to the routes of the `auth` budget per window. */
    AUTH_RATE_LIMIT_MAX: z.coerce.number().int().positive().default(20),
    /** Length of the window of the `auth` budget, in milliseconds. */
    AUTH_RATE_LIMIT_WINDOW_MS: z.coerce.number().int().positive().default(60_000),
    /**
     * Requests one client (IP address) may send to the routes of the `trade` budget per window: the
     * hub and delivery quotes and the trip commit (ADR-0013).
     */
    TRADE_RATE_LIMIT_MAX: z.coerce.number().int().positive().default(120),
    /** Length of the window of the `trade` budget, in milliseconds. */
    TRADE_RATE_LIMIT_WINDOW_MS: z.coerce.number().int().positive().default(60_000),
    /**
     * Requests one client (IP address) may send to the routes of the `write` budget per window:
     * every other state-changing route (the station, production and mining commands, the scan and
     * the logout).
     */
    WRITE_RATE_LIMIT_MAX: z.coerce.number().int().positive().default(300),
    /** Length of the window of the `write` budget, in milliseconds. */
    WRITE_RATE_LIMIT_WINDOW_MS: z.coerce.number().int().positive().default(60_000),
    /**
     * Openings of the live update stream (`GET /v1/stream`, the `stream` budget) one client (IP
     * address) may send per window. A browser tab opens it once per visible period and again after
     * a lost connection.
     */
    STREAM_RATE_LIMIT_MAX: z.coerce.number().int().positive().default(30),
    /** Length of the window of the `stream` budget, in milliseconds. */
    STREAM_RATE_LIMIT_WINDOW_MS: z.coerce.number().int().positive().default(60_000),
    /**
     * Open live update streams one player may hold at once (one per visible tab). A further
     * opening answers `429 stream_limit_reached`, and that tab polls.
     */
    STREAM_MAX_PER_PLAYER: z.coerce.number().int().positive().default(4),
    /**
     * Open live update streams one API process holds at once, over all players. A further opening
     * answers `429 stream_limit_reached`.
     */
    STREAM_MAX_TOTAL: z.coerce.number().int().positive().default(1000),
    /**
     * Milliseconds between two heartbeats of the open live update streams. Each heartbeat sends a
     * comment line, which keeps proxies from closing an idle connection, and closes the streams
     * whose session ended.
     */
    STREAM_HEARTBEAT_MS: z.coerce.number().int().positive().default(25_000),
    /**
     * Messages one player may send to the world chat within `CHAT_POST_WINDOW_SECONDS`, whether they
     * are posted or refused.
     */
    CHAT_POST_MAX: z.coerce.number().int().positive().default(5),
    /** Length of the sliding window of `CHAT_POST_MAX`, in seconds. */
    CHAT_POST_WINDOW_SECONDS: z.coerce.number().int().positive().default(30),
    /**
     * How long the first message that the check refuses bans its author from posting, in seconds.
     * Each further one doubles the ban, up to `CHAT_BAN_MAX_SECONDS`.
     */
    CHAT_BAN_BASE_SECONDS: z.coerce.number().int().positive().default(60),
    /** The longest ban from posting, in seconds. */
    CHAT_BAN_MAX_SECONDS: z.coerce.number().int().positive().default(86_400),
    /** Days after the end of a player's last ban when the next ban starts at the base again. */
    CHAT_BAN_FORGET_DAYS: z.coerce.number().int().positive().default(7),
    /**
     * How long a message of the world chat is kept, in days. The cleanup event
     * `world.chat_messages.cleanup.v1` deletes older ones every hour.
     */
    CHAT_MESSAGE_RETENTION_DAYS: z.coerce.number().int().positive().default(30),
    /**
     * Whether Jev, TypeSafe's decision model, checks the text of each message a player posts to the
     * world chat before it is stored (`JevChatModerator`). Defaults to `true`, in development too,
     * and to `false` in test, where no request may leave the machine. When it is on without a
     * `CHAT_MODERATION_API_KEY`, the game runs but no chat message can be posted. Resolved below,
     * once `NODE_ENV` is known.
     */
    CHAT_MODERATION_ENABLED: booleanFlagSchema,
    /** API key of the service at `CHAT_MODERATION_BASE_URL`. */
    CHAT_MODERATION_API_KEY: z.preprocess(emptyAsUnset, z.string().optional()),
    /** Root of the API that serves Jev, without `/v1/systemone`: Runware, or another provider. */
    CHAT_MODERATION_BASE_URL: z.preprocess(
      emptyAsUnset,
      z.url({ protocol: /^https?$/ }).default('https://api.runware.ai'),
    ),
    /** The Jev model that checks the chat, as the API at `CHAT_MODERATION_BASE_URL` names it. */
    CHAT_MODERATION_MODEL: z.preprocess(emptyAsUnset, z.string().default('typesafe:jev@1.16')),
    /**
     * The probability, from 0 to 1, from which a problem Jev sees in a message refuses it. Lower
     * refuses more messages, harmless ones included.
     */
    CHAT_MODERATION_THRESHOLD: z.preprocess(
      emptyAsUnset,
      z.coerce.number().gt(0).max(1).default(0.7),
    ),
    /** Reverse proxies whose `X-Forwarded-For` is trusted (`trustProxySchema`). Default: none. */
    TRUST_PROXY: trustProxySchema,
    GOOGLE_CLIENT_ID: z.string().default(''),
    GOOGLE_ALLOWED_ISSUERS: z.string().default('accounts.google.com,https://accounts.google.com'),
    /** Directory of the game config files. Defaults to the repository's `gameconfig/`. */
    GAME_CONFIG_DIR: z.string().min(1).optional(),
    /**
     * Whether the API process also runs the domain event agent. Defaults to `true` in development,
     * so `npm run dev:api` alone plays the game, and to `false` in test and production, where a
     * separate worker (`src/worker.ts`) runs it. Resolved below, once `NODE_ENV` is known.
     */
    RUN_WORKER_IN_PROCESS: booleanFlagSchema,
    /**
     * Whether the clock of the process can be moved forward by `POST /v1/test/clock/advance`, for
     * the end-to-end tests (roadmap item `P8-04`). Defaults to `false`. Refused in production, and
     * refused unless the domain event agent runs in this process (`RUN_WORKER_IN_PROCESS`): the
     * offset lives in the memory of one process, so a separate worker would not see it. The
     * worker refuses to start with it. Resolved below with `RUN_WORKER_IN_PROCESS`.
     */
    TEST_CLOCK_ENABLED: booleanFlagSchema,
    /**
     * How often the domain event agent looks for events due within its next 10-second window, in
     * milliseconds. Used by the worker and by the API when it runs the agent.
     */
    DOMAIN_EVENTS_POLL_INTERVAL_MS: z.coerce.number().int().positive().default(10_000),
    /**
     * How long the response of an idempotent command is kept for its `Idempotency-Key`, in hours.
     * A key sent again within this time replays the response; the cleanup event
     * `world.idempotency_keys.cleanup.v1` deletes older keys, so a key may be honoured for up to
     * one cleanup interval longer, and for as long as the worker that runs the event is stopped.
     */
    IDEMPOTENCY_KEY_RETENTION_HOURS: z.coerce.number().int().positive().default(24),
    /**
     * The least time between two writes of a player's `last_seen_at`, in seconds (ADR-0011, section
     * 5). An authenticated request writes it when it is older than this or lies in an earlier UTC
     * day, so the first connection of every day is always recorded.
     */
    LAST_SEEN_THROTTLE_SECONDS: z.coerce.number().int().positive().default(300),
    /**
     * The least gap between a player's stored `last_seen_at` and an authenticated request, in
     * seconds, for the request to count as a return after an absence, which the "While you were
     * away" summary then covers (roadmap item `P8-02`). It must be greater than
     * `LAST_SEEN_THROTTLE_SECONDS`: `last_seen_at` may lag the player's last request by up to the
     * throttle, so a smaller value would take a player who never left for one who came back.
     */
    AWAY_SUMMARY_MIN_ABSENCE_SECONDS: z.coerce.number().int().positive().default(1800),
    /**
     * Bearer token a scrape of `GET /metrics` (and of the worker's metrics server) must send.
     * Optional outside production, where unset leaves the metrics open; required in production.
     */
    METRICS_TOKEN: z.preprocess(emptyAsUnset, z.string().optional()),
    /**
     * Port of the worker's metrics server (`GET /metrics`). Unset, the worker serves no metrics.
     * The API ignores it: it serves `/metrics` on `PORT`.
     */
    WORKER_METRICS_PORT: z.preprocess(
      emptyAsUnset,
      z.coerce.number().int().min(1).max(65_535).optional(),
    ),
    /**
     * API that the bots' language model is called through (`src/bots.ts`): `anthropic`, the
     * Messages API, or `openai_compatible`, the chat completions API that OpenAI, Ollama, vLLM and
     * most local servers offer. Only the bots process reads the `BOTS_*` variables.
     */
    BOTS_LLM_PROVIDER: z.enum(['anthropic', 'openai_compatible']).default('anthropic'),
    /**
     * Model of the bots, such as `claude-haiku-5-5`. Unset, no model is called: the bots play the
     * default strategy of their archetype and do not chat.
     */
    BOTS_LLM_MODEL: z.preprocess(emptyAsUnset, z.string().optional()),
    /**
     * Endpoint of the model, such as `http://localhost:11434/v1`. Unset, the provider's own.
     * `openai_compatible` has none, and requires it as soon as a model is set.
     */
    BOTS_LLM_BASE_URL: z.preprocess(emptyAsUnset, z.url({ protocol: /^https?$/ }).optional()),
    /** Key of the endpoint. A local server usually needs none. */
    BOTS_LLM_API_KEY: z.preprocess(emptyAsUnset, z.string().optional()),
    /**
     * How much the model reasons before it answers. `openai_compatible` sends it as
     * `reasoning_effort`; unset, it sends none, for servers that do not know the field. `anthropic`
     * always asks for low effort.
     */
    BOTS_LLM_REASONING_EFFORT: z.preprocess(
      emptyAsUnset,
      z.enum(['none', 'minimal', 'low', 'medium', 'high']).optional(),
    ),
    /** How long one call to the model may take, in milliseconds. */
    BOTS_LLM_TIMEOUT_MS: z.coerce.number().int().positive().default(60_000),
    /**
     * Port of the operator console of the bots process, which shows every bot with its sessions,
     * actions, prompts and answers, and serves its `/metrics`. Unset, there is none. Never publish
     * it: it names the accounts that are bots.
     */
    BOTS_CONSOLE_PORT: z.preprocess(
      emptyAsUnset,
      z.coerce.number().int().min(1).max(65_535).optional(),
    ),
    /**
     * Password of the console (HTTP Basic, any user name). The console does not start without it,
     * in any environment.
     */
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
  })
  .transform(
    ({ RUN_WORKER_IN_PROCESS, TEST_CLOCK_ENABLED, CHAT_MODERATION_ENABLED, ...values }) => ({
      ...values,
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

/** Parsed and validated environment configuration. */
export type Env = z.output<typeof envSchema>

/** The environment is invalid. The message lists every issue as `NAME: problem`, one per line. */
export class EnvConfigError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'EnvConfigError'
  }
}

/**
 * Validates environment variables and applies the defaults.
 *
 * @param source Variables to read, such as `process.env`.
 * @returns The parsed configuration.
 * @throws EnvConfigError listing every invalid or refused variable.
 */
export function parseEnv(source: Record<string, string | undefined>): Env {
  const result = envSchema.safeParse(source)
  if (!result.success) {
    const issues = result.error.issues.map((issue) => `- ${issue.path.join('.')}: ${issue.message}`)
    throw new EnvConfigError(`Invalid environment:\n${issues.join('\n')}`)
  }
  return result.data
}

/**
 * Connection string of the database this process uses: `DATABASE_URL_TEST` when `NODE_ENV` is
 * `test`, `DATABASE_URL` otherwise.
 *
 * @param env Parsed environment.
 * @returns The connection string.
 */
export function activeDatabaseUrl(
  env: Pick<Env, 'NODE_ENV' | 'DATABASE_URL' | 'DATABASE_URL_TEST'>,
): string {
  return env.NODE_ENV === 'test' ? env.DATABASE_URL_TEST : env.DATABASE_URL
}
