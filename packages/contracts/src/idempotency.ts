import { z } from 'zod'

/** In lower case, as Node reports header names. */
export const IDEMPOTENCY_KEY_HEADER = 'idempotency-key'

export const IDEMPOTENCY_KEY_MAX_LENGTH = 255

/** A header sent twice arrives as one value joined with `, `, which this schema refuses. */
export const idempotencyKeySchema = z
  .string()
  .min(1)
  .max(IDEMPOTENCY_KEY_MAX_LENGTH)
  .regex(/^[\x21-\x7e]+$/, { message: 'Expected visible ASCII characters only' })
