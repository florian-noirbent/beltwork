import { z } from 'zod'
import { commanderPortraitSchema } from './auth.js'
import {
  coordinateSchema,
  countSchema,
  entityIdSchema,
  isoDateTimeSchema,
  requestUuidSchema,
  singleQueryValueSchema,
  stationPlaceShape,
} from './common.js'
import { cyclerPathSchema } from './contract.js'
import {
  apiErrorSchema,
  invalidPayloadErrorSchema,
  unauthorizedErrorSchema,
  rateLimitedErrorSchema,
} from './errors.js'
import { hubOperatorSchema } from './hub.js'
import { openHelpRequestSchema } from './help.js'
import type { RouteContract } from './route.js'

const worldBoundsSchema = z.strictObject({
  min_x: z.number(),
  max_x: z.number(),
  min_y: z.number(),
  max_y: z.number(),
})

/** In a query string. It must fit a 32-bit signed integer. */
const coordinateTokenSchema = z
  .string()
  .regex(/^-?\d+$/, 'Expected an integer coordinate')
  .transform(Number)
  .pipe(coordinateSchema)

/** `min_x,min_y,max_x,max_y`, edges included, such as `bbox=0,0,2500,2500`. */
const mapBoundingBoxSchema = singleQueryValueSchema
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

/** Without `bbox`, the map holds the whole world. The asteroids drift, so `bbox` never cuts them. */
export const mapQuerySchema = z.object({
  bbox: mapBoundingBoxSchema.optional(),
})

/**
 * `tier` is the visual tier of the station, which picks its image. `help_request` is the crate its
 * player waits for, which any other player can send.
 */
export const mapStationSchema = z.strictObject({
  id: entityIdSchema,
  ...stationPlaceShape,
  name: z.string(),
  tier: z.int().positive(),
  help_request: openHelpRequestSchema.nullable(),
})

export type MapStation = z.infer<typeof mapStationSchema>

export const mapHubSchema = z.strictObject({
  id: z.string(),
  name: z.string(),
  operator: hubOperatorSchema,
  x: coordinateSchema,
  y: coordinateSchema,
})

export type MapHub = z.infer<typeof mapHubSchema>

/** In map units per hour. */
const mapDriftSchema = z.strictObject({ x: z.number(), y: z.number() })

/**
 * An asteroid drifts: `x` and `y` are where it was at `positioned_at`, not where it is. A client
 * computes where it is with `driftAt` of `@beltwork/domain`, and from that whether it is in the scan
 * area.
 *
 * `occupied_until` is when the rig that mines there now, of any station, leaves if nothing recalls it,
 * or `null` without one. A rig that arrives before then turns back.
 */
export const unscannedMapAsteroidSchema = z.strictObject({
  id: entityIdSchema,
  x: coordinateSchema,
  y: coordinateSchema,
  positioned_at: isoDateTimeSchema,
  drift: mapDriftSchema,
  occupied_until: isoDateTimeSchema.nullable(),
  is_scanned: z.literal(false),
})

/**
 * `scanned_remaining_units` is the amount at scan time. The template fields are left out when the
 * config no longer has the template.
 */
export const scannedMapAsteroidSchema = z.strictObject({
  id: entityIdSchema,
  x: coordinateSchema,
  y: coordinateSchema,
  positioned_at: isoDateTimeSchema,
  drift: mapDriftSchema,
  occupied_until: isoDateTimeSchema.nullable(),
  is_scanned: z.literal(true),
  name: z.string().optional(),
  yield_multiplier: z.number().optional(),
  composition: z.record(z.string(), z.number()).optional(),
  template_id: z.string(),
  scanned_remaining_units: countSchema,
  scanned_at: isoDateTimeSchema,
})

const mapAsteroidSchema = z.discriminatedUnion('is_scanned', [
  unscannedMapAsteroidSchema,
  scannedMapAsteroidSchema,
])

export type MapAsteroid = z.infer<typeof mapAsteroidSchema>

/** A disk around where the station is at the time of the read, edge included. */
const mapScanAreaSchema = z.strictObject({
  x: z.number(),
  y: z.number(),
  range_units: z.number().positive(),
})

export type MapScanArea = z.infer<typeof mapScanAreaSchema>

/**
 * The cycler of the current contract week. A client computes its position with `cyclerPosition` of
 * `@beltwork/domain`.
 */
const mapCyclerSchema = z.strictObject({
  week_id: entityIdSchema,
  opens_at: isoDateTimeSchema,
  closes_at: isoDateTimeSchema,
  path: cyclerPathSchema,
})

export type MapCycler = z.infer<typeof mapCyclerSchema>

/**
 * `bbox` filters `stations` and `hubs` only. `scan_area` is `null` without a station
 * or a built scanner. `cycler` is `null` only when the clock of this server is behind another's.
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

/** The meeting point is where a delivery trip meets the cycler. */
const mapShipDestinationSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('asteroid'), asteroid_id: entityIdSchema }),
  z.strictObject({ kind: z.literal('hub'), hub_id: z.string() }),
  z.strictObject({ kind: z.literal('meeting_point'), x: z.number(), y: z.number() }),
])

/**
 * A mining rig (its destination is an asteroid) or a freighter of another player, on its way
 * between its station and its destination. It has left its station for as long as `launched_at` is
 * past, needs `outbound_ms` for the whole way out and `return_ms` for the whole way home, and is
 * home at `home_at` if nothing recalls it. A rig between the two flights is at its asteroid.
 */
export const mapShipSchema = z.strictObject({
  id: entityIdSchema,
  station_id: entityIdSchema,
  destination: mapShipDestinationSchema,
  launched_at: isoDateTimeSchema,
  home_at: isoDateTimeSchema,
  outbound_ms: countSchema,
  return_ms: countSchema,
})

export type MapShip = z.infer<typeof mapShipSchema>

/**
 * Marks what a read of the ships has seen. A client only sends it back: the number of the oldest
 * transaction still open at the read, and the time of the read in milliseconds.
 */
const mapShipsCursorSchema = z.string().regex(/^\d{1,19}-\d{1,15}$/)

/** Without `since`, the response is full. */
const mapShipsQuerySchema = z.object({
  since: singleQueryValueSchema.pipe(mapShipsCursorSchema).optional(),
})

/**
 * Where another player's station is or drifts to, and the help its player waits for. The client's map
 * has its name.
 */
const mapStationMoveSchema = z.strictObject({
  id: entityIdSchema,
  ...stationPlaceShape,
  help_request: openHelpRequestSchema.nullable(),
})

/**
 * When `is_full`, `ships` holds every ship that is away and `stations` every other station, and they
 * replace what the client has. Otherwise they hold those that changed since the cursor of the
 * request, each replacing the one with its `id`. A ship whose `home_at` is past is home, such as a
 * rig recalled right after its launch. A station may be listed though its place is the same.
 */
export const mapShipsResponseSchema = z.strictObject({
  is_full: z.boolean(),
  cursor: mapShipsCursorSchema,
  ships: z.array(mapShipSchema),
  stations: z.array(mapStationMoveSchema),
})

export type MapShipsResponse = z.infer<typeof mapShipsResponseSchema>

/** `GET /v1/stations/:id/profile` path parameters. */
const stationProfileParamsSchema = z.object({
  id: requestUuidSchema,
})

/**
 * What any player sees of a station's owner. `standing` is their row of the net worth leaderboard,
 * `null` while they are not on it. `last_seen_at` is recorded once every few minutes, and
 * `is_online` allows for that delay.
 */
export const stationProfileResponseSchema = z.strictObject({
  station_id: entityIdSchema,
  display_name: z.string(),
  portrait: commanderPortraitSchema,
  standing: z.strictObject({ rank: z.int().positive(), score: countSchema }).nullable(),
  is_online: z.boolean(),
  last_seen_at: isoDateTimeSchema.nullable(),
})

export type StationProfileResponse = z.infer<typeof stationProfileResponseSchema>

/** `POST /v1/asteroids/:id/scan` path parameters. */
const asteroidParamsSchema = z.object({
  id: requestUuidSchema,
})

const asteroidScanResponseSchema = z.strictObject({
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
  getMapShips: {
    method: 'GET',
    path: '/v1/map/ships',
    summary:
      "List the other players' mining rigs and freighters that are away and where their stations are, or what changed since a cursor.",
    query: mapShipsQuerySchema,
    responses: {
      200: mapShipsResponseSchema,
      400: invalidPayloadErrorSchema,
      401: unauthorizedErrorSchema,
    },
  },
  getStationProfile: {
    method: 'GET',
    path: '/v1/stations/:id/profile',
    summary: 'Show the owner of a station of the map: portrait, leaderboard rank, last connection.',
    params: stationProfileParamsSchema,
    responses: {
      200: stationProfileResponseSchema,
      400: invalidPayloadErrorSchema,
      401: unauthorizedErrorSchema,
      404: apiErrorSchema(['station_not_found']),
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
