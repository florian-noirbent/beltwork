import { z } from 'zod'
import { unauthorizedErrorSchema } from './errors.js'
import type { RouteContract } from './route.js'

const livenessResponseSchema = z.strictObject({
  status: z.literal('ok'),
})

/** The database answers and has every migration of the code. */
const readinessResponseSchema = z.strictObject({
  status: z.literal('ready'),
})

/** `check_failed` means that the check itself failed (the API logs why). */
export const notReadyReasonSchema = z.enum([
  'database_unreachable',
  'migrations_pending',
  'check_failed',
])

export type NotReadyReason = z.infer<typeof notReadyReasonSchema>

/** Not the `{ error }` envelope of the routes. */
const notReadyResponseSchema = z.strictObject({
  status: z.literal('not_ready'),
  reason: notReadyReasonSchema,
})

export type NotReadyResponse = z.infer<typeof notReadyResponseSchema>

/** Prometheus text format, not JSON. */
const metricsResponseSchema = z.string()

export const healthRoutes = {
  live: {
    method: 'GET',
    path: '/live',
    summary: 'Liveness probe.',
    responses: {
      200: livenessResponseSchema,
    },
  },
  ready: {
    method: 'GET',
    path: '/ready',
    summary: 'Readiness probe: checks the database connection and its migrations.',
    responses: {
      200: readinessResponseSchema,
      503: notReadyResponseSchema,
    },
  },
  metrics: {
    method: 'GET',
    path: '/metrics',
    summary:
      'Metrics in the Prometheus text format. Needs METRICS_TOKEN as a bearer token when set.',
    responses: {
      200: metricsResponseSchema,
      401: unauthorizedErrorSchema,
    },
  },
} as const satisfies Record<string, RouteContract>
