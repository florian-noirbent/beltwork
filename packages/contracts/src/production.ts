import { z } from 'zod'
import {
  apiErrorSchema,
  idempotencyKeyReusedErrorSchema,
  invalidPayloadErrorSchema,
  unauthorizedErrorSchema,
  rateLimitedErrorSchema,
} from './errors.js'
import type { RouteContract } from './route.js'
import { stationBuildingParamsSchema, stationSnapshotResponseSchema } from './station.js'

/**
 * `PUT /v1/station/buildings/:buildingId/production` body: the blueprint to run, continuously or
 * for `batch_count` cycles (ADR-0006, section 4). `batch_count` is a whole number of at least 1;
 * the largest accepted value is `global_rules.max_batch_cycles` of `gameconfig/blueprints.json`,
 * and a larger one answers `400 invalid_batch_count`.
 */
export const startProductionRequestSchema = z.discriminatedUnion('mode', [
  z.object({
    blueprint_id: z.string().min(1),
    mode: z.literal('continuous'),
  }),
  z.object({
    blueprint_id: z.string().min(1),
    mode: z.literal('batch'),
    batch_count: z.int().min(1),
  }),
])

export type StartProductionRequest = z.infer<typeof startProductionRequestSchema>

export const productionRoutes = {
  startProduction: {
    method: 'PUT',
    path: '/v1/station/buildings/:buildingId/production',
    summary:
      "Start a factory job in a building, replacing the building's job. Answers with the station snapshot.",
    params: stationBuildingParamsSchema,
    body: startProductionRequestSchema,
    idempotent: true,
    rateLimit: 'write',
    responses: {
      200: stationSnapshotResponseSchema,
      400: z.union([invalidPayloadErrorSchema, apiErrorSchema(['invalid_batch_count'])]),
      401: unauthorizedErrorSchema,
      404: apiErrorSchema(['station_not_found', 'building_not_found', 'blueprint_not_found']),
      409: apiErrorSchema([
        'blueprint_not_runnable_in_building',
        'building_under_construction',
        'building_level_too_low',
      ]),
      422: idempotencyKeyReusedErrorSchema,
      429: rateLimitedErrorSchema,
    },
  },
  stopProduction: {
    method: 'DELETE',
    path: '/v1/station/buildings/:buildingId/production',
    summary:
      "Stop a building's factory job and return the inputs of its running cycle. Answers with the station snapshot.",
    params: stationBuildingParamsSchema,
    idempotent: true,
    rateLimit: 'write',
    responses: {
      200: stationSnapshotResponseSchema,
      400: invalidPayloadErrorSchema,
      401: unauthorizedErrorSchema,
      404: apiErrorSchema(['station_not_found', 'building_not_found', 'factory_job_not_found']),
      422: idempotencyKeyReusedErrorSchema,
      429: rateLimitedErrorSchema,
    },
  },
} as const satisfies Record<string, RouteContract>
