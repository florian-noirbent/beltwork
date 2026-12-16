import { z } from 'zod'
import { isoDateTimeSchema } from './common.js'
import { invalidPayloadErrorSchema } from './errors.js'
import type { RouteContract } from './route.js'

/** The longest single advance of the test clock: one week, in seconds. */
export const MAX_TEST_CLOCK_ADVANCE_SECONDS = 7 * 24 * 60 * 60

/**
 * `POST /v1/test/clock/advance` body: how far to move the clock forward, in whole seconds, from 1
 * to `MAX_TEST_CLOCK_ADVANCE_SECONDS`. The clock never moves back.
 */
export const advanceTestClockRequestSchema = z.strictObject({
  seconds: z.int().min(1).max(MAX_TEST_CLOCK_ADVANCE_SECONDS),
})

export type AdvanceTestClockRequest = z.infer<typeof advanceTestClockRequestSchema>

/**
 * `POST /v1/test/clock/advance` body: the API's time after the advance, and the total of every
 * advance since the process started.
 */
export const advanceTestClockResponseSchema = z.strictObject({
  now: isoDateTimeSchema,
  offset_seconds: z.int().nonnegative(),
})

export type AdvanceTestClockResponse = z.infer<typeof advanceTestClockResponseSchema>

/**
 * Routes that exist only in the end-to-end stack (roadmap item `P8-04`). The API serves them only
 * when `TEST_CLOCK_ENABLED` is on, which its configuration refuses in production, so they are not
 * part of `apiRoutes`: those are the routes every API serves.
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
