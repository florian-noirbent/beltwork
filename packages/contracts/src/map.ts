import { z } from 'zod'
import {
  coordinateSchema,
  countSchema,
  entityIdSchema,
  isoDateTimeSchema,
  requestUuidSchema,
  singleQueryValueSchema,
} from './common.js'
import { cyclerPathSchema } from './contract.js'
import {
  apiErrorSchema,
  invalidPayloadErrorSchema,
  unauthorizedErrorSchema,
  rateLimitedErrorSchema,
} from './errors.js'
import { hubOperatorSchema } from './hub.js'
import type { RouteContract } from './route.js'

/** Rectangle that contains every station, hub and asteroid, in map units. */
export const worldBoundsSchema = z.strictObject({
  min_x: z.number(),
  max_x: z.number(),
  min_y: z.number(),
  max_y: z.number(),
})

export type WorldBounds = z.infer<typeof worldBoundsSchema>

/**
 * One integer map coordinate written in a query string, such as `-120`. It must fit a 32-bit
 * signed integer (`coordinateSchema`).
 */
const coordinateTokenSchema = z
  .string()
  .regex(/^-?\d+$/, 'Expected an integer coordinate')
  .transform(Number)
  .pipe(coordinateSchema)

/**
 * `bbox` query parameter of `GET /v1/map`: `min_x,min_y,max_x,max_y`, four integer map
 * coordinates separated by commas, such as `bbox=0,0,2500,2500`. It parses to a rectangle with the
 * keys of `world_bounds`. Each minimum must be at most its maximum. The bounds are inclusive: a
 * point on an edge is inside.
 */
export const mapBoundingBoxSchema = singleQueryValueSchema
  .pipe(z.string().transform((rawValue) => rawValue.split(',')))
  .pipe(
    z.tuple([
      coordinateTokenSchema,
      coordinateTokenSchema,
      coordinateTokenSchema,
      coordinateTokenSchema,
    ]),
  )
  .transform(([min_x, min_y, max_x, max_y]) => ({ min_x, max_x, min_y, max_y }))
  .refine((box) => box.min_x <= box.max_x && box.min_y <= box.max_y, {
    message: 'Each minimum must be at most its maximum',
  })

export type MapBoundingBox = z.output<typeof mapBoundingBoxSchema>

/**
 * `GET /v1/map` query string. `bbox` (`mapBoundingBoxSchema`) is optional and may be given at most
 * once. With it, the map holds only the stations, hubs and asteroids inside the box; without it, the
 * whole world.
 */
export const mapQuerySchema = z.object({
  bbox: mapBoundingBoxSchema.optional(),
})

export type MapQuery = z.output<typeof mapQuerySchema>

/**
 * A station on the map. `name` is the owner's display name. `tier` is the station's visual tier
 * (`station_tiers` of `gameconfig/buildings.json`), from the sum of its built building levels,
 * which picks the image the map draws. It is cosmetic: there is no station level (ADR-0005).
 */
export const mapStationSchema = z.strictObject({
  id: entityIdSchema,
  x: coordinateSchema,
  y: coordinateSchema,
  name: z.string(),
  tier: z.int().positive(),
})

export type MapStation = z.infer<typeof mapStationSchema>

/**
 * A trading hub on the map (decision D10): its id, name, operator and position, from
 * `gameconfig/hubs.json`. Its stocks and prices are not on the map: `GET /v1/hubs` serves them.
 */
export const mapHubSchema = z.strictObject({
  id: z.string(),
  name: z.string(),
  operator: hubOperatorSchema,
  x: coordinateSchema,
  y: coordinateSchema,
})

export type MapHub = z.infer<typeof mapHubSchema>

/**
 * An asteroid the player has never scanned: position only. `in_scan_range` (on both variants) is
 * `true` when the asteroid lies within the reader's scan area (`scan_area` of the map body), so
 * that `POST /v1/asteroids/:id/scan` would not refuse it with `out_of_range`.
 */
export const unscannedMapAsteroidSchema = z.strictObject({
  id: entityIdSchema,
  x: coordinateSchema,
  y: coordinateSchema,
  is_scanned: z.literal(false),
  in_scan_range: z.boolean(),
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
  in_scan_range: z.boolean(),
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

/**
 * Where the reader's station can scan (decision D18): the disk of radius `range_units` around the
 * station at (`x`, `y`), its edge included. The range is the scanner's range stat at the level the
 * station had when it was last settled.
 */
export const mapScanAreaSchema = z.strictObject({
  x: coordinateSchema,
  y: coordinateSchema,
  range_units: z.number().positive(),
})

export type MapScanArea = z.infer<typeof mapScanAreaSchema>

/**
 * The Aldrin Cycler of the current contract week (ADR-0011, section 2): the id of its week, the
 * week's `opens_at` and `closes_at`, and its stored path. The body holds no position: the cycler
 * is at `path.entry` at `opens_at`, at `path.exit` at `closes_at` and moves in a straight line at
 * constant speed in between, so a client computes where it is at any instant with
 * `cyclerPosition` of `@beltwork/domain`.
 */
export const mapCyclerSchema = z.strictObject({
  week_id: entityIdSchema,
  opens_at: isoDateTimeSchema,
  closes_at: isoDateTimeSchema,
  path: cyclerPathSchema,
})

export type MapCycler = z.infer<typeof mapCyclerSchema>

/**
 * `GET /v1/map` body. `world_bounds` is always the whole world. `stations`, `hubs` and `asteroids`
 * hold every station, every configured hub (in the order of `gameconfig/hubs.json`) and every
 * asteroid that the map shows (not depleted, or depleted while a rig still works it), or only those
 * inside the `bbox` of the query when it is given. `scan_area` is the
 * reader's scan area, which the `bbox` does not cut, or `null` when the reader has no station or
 * no built scanner, in which case no asteroid is `in_scan_range`. `cycler` is the cycler of the
 * week that contains the request's clock time, which the `bbox` does not cut either; it is `null`
 * only when that week has no row and a later week has one, which only a server whose clock is
 * behind another's can meet.
 */
export const mapSnapshotResponseSchema = z.strictObject({
  world_bounds: worldBoundsSchema,
  stations: z.array(mapStationSchema),
  hubs: z.array(mapHubSchema),
  asteroids: z.array(mapAsteroidSchema),
  scan_area: mapScanAreaSchema.nullable(),
  cycler: mapCyclerSchema.nullable(),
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
    summary:
      "Return world bounds, stations, hubs, asteroids and the week's Aldrin Cycler for the map view.",
    query: mapQuerySchema,
    responses: {
      200: mapSnapshotResponseSchema,
      400: invalidPayloadErrorSchema,
      401: unauthorizedErrorSchema,
    },
  },
  scanAsteroid: {
    method: 'POST',
    path: '/v1/asteroids/:id/scan',
    summary:
      "Store or refresh the player's scan snapshot of an asteroid within the station's scan range.",
    params: asteroidParamsSchema,
    rateLimit: 'write',
    responses: {
      200: asteroidScanResponseSchema,
      400: invalidPayloadErrorSchema,
      401: unauthorizedErrorSchema,
      404: apiErrorSchema(['station_not_found', 'asteroid_not_found']),
      409: apiErrorSchema(['scanner_required', 'out_of_range']),
      429: rateLimitedErrorSchema,
    },
  },
} as const satisfies Record<string, RouteContract>
