import { z } from 'zod'
import type { RouteContract } from './route.js'

/** `GET /live` body: the process is up. */
export const livenessResponseSchema = z.strictObject({
  status: z.literal('ok'),
})

export type LivenessResponse = z.infer<typeof livenessResponseSchema>

/** `GET /ready` body when the database answers. */
export const readinessResponseSchema = z.strictObject({
  status: z.literal('ready'),
})

export type ReadinessResponse = z.infer<typeof readinessResponseSchema>

/**
 * `GET /ready` body with status 503, when the readiness check fails. Probes read the status
 * code; unlike route errors, this body is not the `{ error }` envelope.
 */
export const notReadyResponseSchema = z.strictObject({
  status: z.literal('not_ready'),
})

export type NotReadyResponse = z.infer<typeof notReadyResponseSchema>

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
    summary: 'Readiness probe: checks the database connection.',
    responses: {
      200: readinessResponseSchema,
      503: notReadyResponseSchema,
    },
  },
} as const satisfies Record<string, RouteContract>
