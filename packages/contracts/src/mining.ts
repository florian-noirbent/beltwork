import { z } from 'zod'
import { requestUuidSchema } from './common.js'
import {
  apiErrorSchema,
  idempotencyKeyReusedErrorSchema,
  invalidPayloadErrorSchema,
  unauthorizedErrorSchema,
  rateLimitedErrorSchema,
} from './errors.js'
import type { RouteContract } from './route.js'
import { stationSnapshotResponseSchema } from './station.js'

/** `POST /v1/mining/operations` body. */
export const startMiningOperationRequestSchema = z.object({
  asteroid_id: requestUuidSchema,
})

export type StartMiningOperationRequest = z.infer<typeof startMiningOperationRequestSchema>

/** `PATCH /v1/mining/operations/:operationId` path parameters. */
export const miningOperationParamsSchema = z.object({
  operationId: requestUuidSchema,
})

export type MiningOperationParams = z.infer<typeof miningOperationParamsSchema>

/** `PATCH /v1/mining/operations/:operationId` body. */
export const recallMiningOperationRequestSchema = z.object({
  action: z.literal('recall'),
})

export type RecallMiningOperationRequest = z.infer<typeof recallMiningOperationRequestSchema>

export const miningRoutes = {
  startOperation: {
    method: 'POST',
    path: '/v1/mining/operations',
    summary: 'Send a mining rig to an asteroid. Answers with the station snapshot.',
    body: startMiningOperationRequestSchema,
    idempotent: true,
    rateLimit: 'write',
    responses: {
      200: stationSnapshotResponseSchema,
      400: invalidPayloadErrorSchema,
      401: unauthorizedErrorSchema,
      404: apiErrorSchema(['station_not_found', 'asteroid_not_found']),
      409: apiErrorSchema([
        'no_available_mining_rig',
        'scan_required',
        'asteroid_exhausted',
        'storage_full',
        'insufficient_power',
      ]),
      422: idempotencyKeyReusedErrorSchema,
      429: rateLimitedErrorSchema,
    },
  },
  recallOperation: {
    method: 'PATCH',
    path: '/v1/mining/operations/:operationId',
    summary: 'Recall a rig that is flying out or mining. Answers with the station snapshot.',
    params: miningOperationParamsSchema,
    body: recallMiningOperationRequestSchema,
    idempotent: true,
    rateLimit: 'write',
    responses: {
      200: stationSnapshotResponseSchema,
      400: invalidPayloadErrorSchema,
      401: unauthorizedErrorSchema,
      404: apiErrorSchema(['station_not_found', 'asteroid_not_found', 'operation_not_found']),
      409: apiErrorSchema(['operation_not_recallable']),
      422: idempotencyKeyReusedErrorSchema,
      429: rateLimitedErrorSchema,
    },
  },
} as const satisfies Record<string, RouteContract>
