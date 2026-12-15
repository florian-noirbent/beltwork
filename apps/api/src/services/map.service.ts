import type {
  MapAsteroid,
  MapBoundingBox,
  MapSnapshotResponse,
  MapStation,
} from '@beltwork/contracts'
import type { GameCatalog } from '@beltwork/game-config'
import { and, between, eq, exists, isNull, or } from 'drizzle-orm'
import type { PgColumn } from 'drizzle-orm/pg-core'
import { asteroid, miningOperations, players, scannedAsteroids, stations } from '../db/schema.js'
import { mapRules } from '../map/config.js'
import type { AppServices } from '../types/api.js'

/**
 * The map read model behind `GET /v1/map`.
 *
 * The response is assembled from readers. Each reader returns one part of the map (the stations,
 * the asteroids) for a `MapReadScope`, with one query that selects only the columns it needs.
 * `getMapSnapshot` runs them together, so a map read costs one query per reader, whatever the
 * number of rows. A new part of the map (the hubs of roadmap item P7-09, the cycler of P7-11) is
 * one more reader and one more field of the response.
 */

/**
 * Who reads the map and which part of it.
 *
 * - `playerId`: the reader, whose scans decide what each asteroid shows.
 * - `area`: the rectangle to read, bounds included, or `null` for the whole world.
 */
export type MapReadScope = {
  playerId: string
  area: MapBoundingBox | null
}

/** The services a map reader may use. */
export type MapReadServices = Pick<AppServices, 'db' | 'catalog'>

/** Loads one part of the map for a scope. */
export type MapReader<Part> = (services: MapReadServices, scope: MapReadScope) => Promise<Part>

/**
 * Condition that keeps the rows whose position lies in the area, bounds included. The `x` and
 * `y` columns of `stations` and `asteroid` both have an index.
 *
 * @param position The position columns of the table.
 * @param area The rectangle, or `null` for the whole world.
 * @returns The condition, or `undefined` (no condition) for the whole world.
 */
function inArea(position: { x: PgColumn; y: PgColumn }, area: MapBoundingBox | null) {
  if (!area) {
    return undefined
  }

  return and(
    between(position.x, area.min_x, area.max_x),
    between(position.y, area.min_y, area.max_y),
  )
}

/**
 * Reads the stations in the scope's area, each named after its owner, in one query that joins
 * `players`.
 */
export const readMapStations: MapReader<MapStation[]> = async ({ db }, { area }) => {
  return db
    .select({
      id: stations.id,
      x: stations.x,
      y: stations.y,
      name: players.displayName,
    })
    .from(stations)
    .innerJoin(players, eq(players.id, stations.playerId))
    .where(inArea(stations, area))
}

/** One asteroid row with the reader's scan of it, if any. */
export type MapAsteroidRow = {
  id: string
  x: number
  y: number
  templateId: string
  scannedRemainingUnits: number | null
  scannedAt: Date | null
}

/**
 * Turns an asteroid row into its map entry. An asteroid the reader has not scanned shows its
 * position only. A scanned one adds the scan snapshot and, while its template is in the config,
 * the template's name, yield multiplier and composition.
 *
 * @param row The asteroid and the reader's scan of it.
 * @param templateById The asteroid templates of the config, by id.
 * @returns The map entry.
 */
export function toMapAsteroid(
  row: MapAsteroidRow,
  templateById: GameCatalog['asteroidTemplatesById'],
): MapAsteroid {
  if (row.scannedRemainingUnits === null || row.scannedAt === null) {
    return { id: row.id, x: row.x, y: row.y, is_scanned: false }
  }

  const template = templateById.get(row.templateId)
  return {
    id: row.id,
    x: row.x,
    y: row.y,
    is_scanned: true,
    name: template?.name,
    yield_multiplier: template?.yield_multiplier,
    composition: template?.composition,
    template_id: row.templateId,
    scanned_remaining_units: row.scannedRemainingUnits,
    scanned_at: row.scannedAt.toISOString(),
  }
}

/**
 * Reads the asteroids in the scope's area that are not depleted, or that are depleted while an
 * operation of any station on them is still active, in one query that joins the reader's own scans
 * (`scanned_asteroids` holds at most one row per player and asteroid).
 *
 * A launch that reserves an asteroid's last units depletes it at once (ADR-0010), long before the
 * rig arrives. The asteroid stays on the map until no operation on it is active, so the rig's
 * target, its overlay and the panel with the recall button stay reachable for the whole trip, and
 * a recall that gives units back finds it in place. An operation is active until a settle of its
 * station records its return, so a depleted asteroid may stay a little after the rig is home,
 * until the station's wake event or a request settles it. The check uses the partial index
 * `mining_operations_active_asteroid_idx`.
 */
export const readMapAsteroids: MapReader<MapAsteroid[]> = async (
  { db, catalog },
  { playerId, area },
) => {
  const rows = await db
    .select({
      id: asteroid.id,
      x: asteroid.x,
      y: asteroid.y,
      templateId: asteroid.templateId,
      scannedRemainingUnits: scannedAsteroids.remainingUnits,
      scannedAt: scannedAsteroids.scannedAt,
    })
    .from(asteroid)
    .leftJoin(
      scannedAsteroids,
      and(eq(scannedAsteroids.asteroidId, asteroid.id), eq(scannedAsteroids.playerId, playerId)),
    )
    .where(
      and(
        or(
          eq(asteroid.isDepleted, false),
          exists(
            db
              .select({ id: miningOperations.id })
              .from(miningOperations)
              .where(
                and(
                  eq(miningOperations.asteroidId, asteroid.id),
                  isNull(miningOperations.completedAt),
                ),
              ),
          ),
        ),
        inArea(asteroid, area),
      ),
    )

  return rows.map((row) => toMapAsteroid(row, catalog.asteroidTemplatesById))
}

/**
 * Reads the map for a player: the world bounds from the config, and the stations and asteroids of
 * the scope's area. It runs one query per reader (two today) and takes no lock.
 *
 * @param services The database and the game config.
 * @param scope The reader and the area to read.
 * @returns The `GET /v1/map` body.
 */
export async function getMapSnapshot(
  services: MapReadServices,
  scope: MapReadScope,
): Promise<MapSnapshotResponse> {
  const { worldBounds } = mapRules(services.catalog)
  const [mapStations, mapAsteroids] = await Promise.all([
    readMapStations(services, scope),
    readMapAsteroids(services, scope),
  ])

  return {
    world_bounds: {
      min_x: worldBounds.minX,
      max_x: worldBounds.maxX,
      min_y: worldBounds.minY,
      max_y: worldBounds.maxY,
    },
    stations: mapStations,
    asteroids: mapAsteroids,
  }
}
