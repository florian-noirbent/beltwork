import { DrizzleQueryError } from 'drizzle-orm'
import { stdSerializers, type SerializedError } from 'pino'

/** What replaces the parameters of a failed query in a log line. */
export const REDACTED_QUERY_PARAMS = 'params: [redacted]'

/**
 * The text a `DrizzleQueryError` puts in its message (and so in its stack) for the parameters of
 * the failed query, for the error and each error of its `cause` chain.
 *
 * @param error Logged error.
 * @returns One `params: ...` text per failed query found.
 */
function queryParamTexts(error: unknown): string[] {
  const texts: string[] = []
  const seen = new Set<unknown>()
  let current = error
  while (current instanceof Error && !seen.has(current)) {
    seen.add(current)
    if (current instanceof DrizzleQueryError) {
      // Drizzle builds the message as `Failed query: ${query}\nparams: ${params}`.
      texts.push(`params: ${String(current.params)}`)
    }
    current = current.cause
  }
  return texts
}

/**
 * Pino's error serializer, without the parameters of a failed query.
 *
 * A failed Drizzle query throws a `DrizzleQueryError` whose message, and so whose stack, ends
 * with the query's parameters, and which carries them as `params`. They can hold secrets: the
 * account settings update sends the new password hash as a parameter. This serializer keeps the
 * SQL text, which has only placeholders (`$1`), and replaces the parameters with
 * `REDACTED_QUERY_PARAMS` in `message` and `stack` and with `[redacted]` in `params`, also when
 * the query error is the `cause` of the logged error.
 *
 * PostgreSQL's own message and `detail`, carried by the `cause`, are kept: they name the failure
 * and can echo a value (a unique violation's detail names the duplicated key, such as an email).
 *
 * @param error Value logged under `err`.
 * @returns The serialized error. Pino returns a value that is not an error as it is.
 */
export function serializeLoggedError(error: Error): SerializedError {
  const serialized = stdSerializers.err(error)
  for (const text of queryParamTexts(error)) {
    serialized.message = serialized.message.replaceAll(text, REDACTED_QUERY_PARAMS)
    serialized.stack = serialized.stack.replaceAll(text, REDACTED_QUERY_PARAMS)
    if ('params' in serialized) {
      serialized.params = '[redacted]'
    }
  }
  return serialized
}

/**
 * Serializers of the API logger: Fastify's defaults, with `serializeLoggedError` for `err`.
 * Fastify merges them over its own `req` and `res` serializers.
 */
export const logSerializers = {
  err: serializeLoggedError,
}
