import { z } from 'zod'
import { isoDateTimeSchema } from './common.js'
import { invalidPayloadErrorSchema } from './errors.js'
import type { RouteContract } from './route.js'

/** One week. */
export const MAX_TEST_CLOCK_ADVANCE_SECONDS = 7 * 24 * 60 * 60

/** The clock never moves back. */
export const advanceTestClockRequestSchema = z.strictObject({
  seconds: z.int().min(1).max(MAX_TEST_CLOCK_ADVANCE_SECONDS),
})

export const advanceTestClockResponseSchema = z.strictObject({
  now: isoDateTimeSchema,
  offset_seconds: z.int().nonnegative(),
})

export type AdvanceTestClockResponse = z.infer<typeof advanceTestClockResponseSchema>

/**
 * Served only when `TEST_CLOCK_ENABLED` is on, which production refuses, so they are not part of
 * `apiRoutes`.
 */
export const testRoutes = {
  advanceClock: {
    method: 'POST',
    path: '/v1/test/clock/advance',
    summary:
      'Move the API clock forward (end-to-end stack only: served when TEST_CLOCK_ENABLED is on).',
    body: advanceTestClockRequestSchema,
    responses: {
      200: advanceTestClockResponseSchema,
      400: invalidPayloadErrorSchema,
    },
  },
} as const satisfies Record<string, RouteContract>
