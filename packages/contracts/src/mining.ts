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
import { queueChoiceSchema, stationSnapshotResponseSchema } from './station.js'

/** `POST /v1/mining/operations` body. */
export const startMiningOperationRequestSchema = z.object({
  asteroid_id: requestUuidSchema,
  queue: queueChoiceSchema,
})

const miningOperationParamsSchema = z.object({
  operationId: requestUuidSchema,
})

const waitingTripParamsSchema = z.object({
  tripId: requestUuidSchema,
})

const recallMiningOperationRequestSchema = z.object({
  action: z.literal('recall'),
})

export const miningRoutes = {
  startOperation: {
    method: 'POST',
    path: '/v1/mining/operations',
    summary:
      'Send a mining rig to an asteroid, or queue the trip for a VIP whose rigs are all out. Answers with the station snapshot.',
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
        'vip_required',
        'scan_required',
        'asteroid_exhausted',
        'asteroid_has_rig',
        'storage_full',
        'insufficient_power',
      ]),
      422: idempotencyKeyReusedErrorSchema,
      429: rateLimitedErrorSchema,
    },
  },
  cancelWaitingTrip: {
    method: 'DELETE',
    path: '/v1/mining/queue/:tripId',
    summary: 'Take a waiting mining trip out of the queue. Answers with the station snapshot.',
    params: waitingTripParamsSchema,
    idempotent: true,
    rateLimit: 'write',
    responses: {
      200: stationSnapshotResponseSchema,
      400: invalidPayloadErrorSchema,
      401: unauthorizedErrorSchema,
      404: apiErrorSchema(['station_not_found', 'queue_item_not_found']),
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
