import { z } from 'zod'
import { unauthorizedErrorSchema } from './errors.js'
import type { RouteContract } from './route.js'

/** `GET /live` body: the process is up. */
const livenessResponseSchema = z.strictObject({
  status: z.literal('ok'),
})

/** `GET /ready` body when the database answers and has every migration of the code. */
const readinessResponseSchema = z.strictObject({
  status: z.literal('ready'),
})

/**
 * Why `GET /ready` answers `503`:
 *
 * - `database_unreachable`: the database did not answer;
 * - `migrations_pending`: the database lacks a migration of this code;
 * - `check_failed`: the check itself failed (the API logs why).
 */
export const notReadyReasonSchema = z.enum([
  'database_unreachable',
  'migrations_pending',
  'check_failed',
])

export type NotReadyReason = z.infer<typeof notReadyReasonSchema>

/**
 * `GET /ready` body with status 503, when the readiness check fails. Probes read the status
 * code; unlike route errors, this body is not the `{ error }` envelope.
 */
const notReadyResponseSchema = z.strictObject({
  status: z.literal('not_ready'),
  reason: notReadyReasonSchema,
})

export type NotReadyResponse = z.infer<typeof notReadyResponseSchema>

/**
 * `GET /metrics` body: the metrics of the API process in the Prometheus text exposition format
 * (`text/plain; version=0.0.4`), not JSON.
 */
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
