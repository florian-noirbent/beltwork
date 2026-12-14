import { z } from 'zod'
import {
  coordinateSchema,
  countSchema,
  entityIdSchema,
  isoDateTimeSchema,
  requestUuidSchema,
} from './common.js'
import { apiErrorSchema, invalidPayloadErrorSchema, unauthorizedErrorSchema } from './errors.js'
import type { RouteContract } from './route.js'

/** Rectangle that contains every station and asteroid, in map units. */
export const worldBoundsSchema = z.strictObject({
  min_x: z.number(),
  max_x: z.number(),
  min_y: z.number(),
  max_y: z.number(),
})

export type WorldBounds = z.infer<typeof worldBoundsSchema>

/** A station on the map. `name` is the owner's display name. */
export const mapStationSchema = z.strictObject({
  id: entityIdSchema,
  x: coordinateSchema,
  y: coordinateSchema,
  name: z.string(),
})

export type MapStation = z.infer<typeof mapStationSchema>

/** An asteroid the player has never scanned: position only. */
export const unscannedMapAsteroidSchema = z.strictObject({
  id: entityIdSchema,
  x: coordinateSchema,
  y: coordinateSchema,
  is_scanned: z.literal(false),
})

/**
 * An asteroid the player has scanned, with what the scan revealed. `scanned_remaining_units` is
 * the amount at scan time, not the live amount. `name`, `yield_multiplier` and `composition` come
 * from the asteroid template; they are left out when the template is no longer in the config.
 */
export const scannedMapAsteroidSchema = z.strictObject({
  id: entityIdSchema,
  x: coordinateSchema,
  y: coordinateSchema,
  is_scanned: z.literal(true),
  name: z.string().optional(),
  yield_multiplier: z.number().optional(),
  composition: z.record(z.string(), z.number()).optional(),
  template_id: z.string(),
  scanned_remaining_units: countSchema,
  scanned_at: isoDateTimeSchema,
})

/** An asteroid on the map, told apart by `is_scanned`. */
export const mapAsteroidSchema = z.discriminatedUnion('is_scanned', [
  unscannedMapAsteroidSchema,
  scannedMapAsteroidSchema,
])

export type MapAsteroid = z.infer<typeof mapAsteroidSchema>

/** `GET /v1/map` body: every station and every asteroid that is not depleted. */
export const mapSnapshotResponseSchema = z.strictObject({
  world_bounds: worldBoundsSchema,
  stations: z.array(mapStationSchema),
  asteroids: z.array(mapAsteroidSchema),
})

export type MapSnapshotResponse = z.infer<typeof mapSnapshotResponseSchema>

/** `POST /v1/asteroids/:id/scan` path parameters. */
export const asteroidParamsSchema = z.object({
  id: requestUuidSchema,
})

export type AsteroidParams = z.infer<typeof asteroidParamsSchema>

/** `POST /v1/asteroids/:id/scan` body: the stored scan snapshot. */
export const asteroidScanResponseSchema = z.strictObject({
  scanned: z.literal(true),
  asteroid_id: entityIdSchema,
  remaining_units: countSchema,
  scanned_at: isoDateTimeSchema,
})

export type AsteroidScanResponse = z.infer<typeof asteroidScanResponseSchema>

export const mapRoutes = {
  getMap: {
    method: 'GET',
    path: '/v1/map',
    summary: 'Return world bounds, stations and asteroids for the map view.',
    responses: {
      200: mapSnapshotResponseSchema,
      401: unauthorizedErrorSchema,
    },
  },
  scanAsteroid: {
    method: 'POST',
    path: '/v1/asteroids/:id/scan',
    summary: "Store or refresh the player's scan snapshot of an asteroid.",
    params: asteroidParamsSchema,
    responses: {
      200: asteroidScanResponseSchema,
      400: invalidPayloadErrorSchema,
      401: unauthorizedErrorSchema,
      404: apiErrorSchema(['asteroid_not_found']),
    },
  },
} as const satisfies Record<string, RouteContract>
