import { z } from 'zod'

/**
 * Request header that carries the idempotency key of a command, on the routes whose contract is
 * `idempotent` (see `RouteContract`). HTTP header names are case-insensitive; this is the form
 * Node reports them in.
 */
export const IDEMPOTENCY_KEY_HEADER = 'idempotency-key'

/** Longest idempotency key accepted, in characters. */
export const IDEMPOTENCY_KEY_MAX_LENGTH = 255

/**
 * An idempotency key: 1 to `IDEMPOTENCY_KEY_MAX_LENGTH` visible ASCII characters (no space, no
 * control character). The client chooses it, one per command it means to run once; a random UUID
 * is the usual choice. A header sent twice reaches the API as one value joined with `, `, which
 * this schema refuses.
 */
export const idempotencyKeySchema = z
  .string()
  .min(1)
  .max(IDEMPOTENCY_KEY_MAX_LENGTH)
  .regex(/^[\x21-\x7e]+$/, { message: 'Expected visible ASCII characters only' })
