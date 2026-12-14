import { DrizzleQueryError, sql } from 'drizzle-orm'
import Fastify from 'fastify'
import { describe, expect, it } from 'vitest'
import { db } from '../db/client.js'
import { REDACTED_QUERY_PARAMS, logSerializers, serializeLoggedError } from './log-serializers.js'

const runDbTests = process.env.RUN_DB_TESTS === '1'

/** A password hash, as the account settings update sends it as a query parameter. */
const PASSWORD_HASH = '$argon2id$v=19$m=19456,t=2,p=1$c2VjcmV0LXNhbHQ$secret-hash'

/**
 * Logs `{ err: error }` at level error through a Fastify logger with the API's serializers.
 *
 * @returns The log line, as written.
 */
function logLine(error: unknown): string {
  const lines: string[] = []
  const app = Fastify({
    logger: { serializers: logSerializers, stream: { write: (line) => lines.push(line) } },
  })
  app.log.error({ err: error }, 'failed')
  expect(lines).toHaveLength(1)
  return lines[0] ?? ''
}

describe('serializeLoggedError', () => {
  const queryError = new DrizzleQueryError(
    'update "players" set "password_hash" = $1 where "players"."id" = $2',
    [PASSWORD_HASH, '7b0f1f8e'],
    new Error('connection terminated unexpectedly'),
  )

  it('replaces the parameters of a failed query in its message, stack and params', () => {
    const serialized = serializeLoggedError(queryError)

    expect(JSON.stringify(serialized)).not.toContain('secret-hash')
    expect(serialized.message).toBe(
      `Failed query: ${queryError.query}\n${REDACTED_QUERY_PARAMS}: connection terminated unexpectedly`,
    )
    expect(serialized.stack).toContain(REDACTED_QUERY_PARAMS)
    expect(serialized.params).toBe('[redacted]')
    expect(serialized.query).toBe(queryError.query)
  })

  it('replaces them when the failed query is the cause of the logged error', () => {
    const line = logLine(new Error('station spawn failed', { cause: queryError }))

    expect(line).not.toContain('secret-hash')
    expect(line).toContain(REDACTED_QUERY_PARAMS)
  })

  it('leaves other errors as pino serializes them', () => {
    const error = new Error('boom')
    expect(serializeLoggedError(error)).toMatchObject({
      type: 'Error',
      message: 'boom',
      stack: error.stack,
    })
  })

  describe.runIf(runDbTests)('with a database', () => {
    it('logs a real failed query without its parameter values', async () => {
      // Division by zero: PostgreSQL's own message does not echo the parameter.
      const error: unknown = await db
        .execute(sql`select ${PASSWORD_HASH}::text as hash, 1 / 0 as boom`)
        .then(
          () => undefined,
          (reason: unknown) => reason,
        )
      expect(error).toBeInstanceOf(DrizzleQueryError)

      const line = logLine(error)
      expect(line).not.toContain('secret-hash')
      expect(line).toContain(REDACTED_QUERY_PARAMS)
      expect(line).toContain('division by zero')
    })
  })
})
