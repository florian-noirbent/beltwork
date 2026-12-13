import { z } from 'zod'

/**
 * Session cookie secret used when `SESSION_COOKIE_SECRET` is not set. It is public (it is in this
 * file), so it is accepted outside production only.
 */
export const DEVELOPMENT_SESSION_COOKIE_SECRET = 'dev-change-me-session-secret'

/** Shortest `SESSION_COOKIE_SECRET` accepted in production. */
export const MIN_PRODUCTION_SESSION_COOKIE_SECRET_LENGTH = 32

/** An empty variable (`NAME=` in a `.env` file) counts as not set. */
const emptyAsUnset = (value: unknown) => (value === '' ? undefined : value)

/**
 * Environment schema for API process configuration.
 *
 * Outside production every variable has a default that suits local development: the default
 * session secret, and CORS that reflects any origin. In production the process refuses to start
 * with the default (or a short) session secret, or without `WEB_APP_URL`, the only origin CORS
 * then allows.
 */
const envSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: z.coerce.number().default(3000),
    DATABASE_URL: z.string().default('postgresql://postgres:postgres@localhost:5433/beltwork'),
    DATABASE_URL_TEST: z
      .string()
      .default('postgresql://postgres:postgres@localhost:5433/beltwork_test'),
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
    GOOGLE_CLIENT_ID: z.string().default(''),
    GOOGLE_ALLOWED_ISSUERS: z.string().default('accounts.google.com,https://accounts.google.com'),
    /** Directory of the game config files. Defaults to the repository's `gameconfig/`. */
    GAME_CONFIG_DIR: z.string().min(1).optional(),
  })
  .superRefine((values, context) => {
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

    if (values.WEB_APP_URL === undefined) {
      context.addIssue({
        code: 'custom',
        path: ['WEB_APP_URL'],
        message: 'must be set in production: it is the only origin CORS allows',
      })
    }
  })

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
