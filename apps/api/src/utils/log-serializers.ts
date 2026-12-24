import { DrizzleQueryError } from 'drizzle-orm'
import { stdSerializers, type SerializedError } from 'pino'

/** Replaces the parameters of a failed query in a log line. */
export const REDACTED_QUERY_PARAMS = 'params: [redacted]'

/** For the error and each error of its `cause` chain. */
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
 * Pino's error serializer, without the parameters of a failed query. A `DrizzleQueryError` carries
 * them in `message`, `stack` and `params`, and they can hold secrets such as a password hash. The
 * SQL text and PostgreSQL's own message and `detail` are kept, and the `detail` can echo a value
 * such as an email.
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

/** Fastify merges them over its own `req` and `res` serializers. */
export const logSerializers = {
  err: serializeLoggedError,
}
