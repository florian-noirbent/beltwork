import type {
  AsteroidScanResponse,
  MapAsteroid,
  MapBoundingBox,
  MapCycler,
  MapHub,
  MapScanArea,
  MapSnapshotResponse,
  MapStation,
} from '@beltwork/contracts'
import { isInScanArea, stationScanArea, stationTier, type ScanArea } from '@beltwork/domain'
import type { GameCatalog } from '@beltwork/game-config'
import { and, between, eq, gte, inArray, sql } from 'drizzle-orm'
import type { PgColumn } from 'drizzle-orm/pg-core'
import { contractWeekRulesFromCatalog } from '../application/contract/contract-rules.js'
import { currentContractWeek } from '../application/contract/current-contract-week.js'
import type { StoredContractWeek } from '../application/ports/contract-repository.js'
import { scanAsteroid } from '../application/scan-asteroid.js'
import { asteroid, players, scannedAsteroids, stationBuildings, stations } from '../db/schema.js'
import { DrizzleAsteroidScans } from '../infra/asteroid-scans.js'
import { isOnMap } from '../infra/map-asteroids.js'
import { isActiveStation } from '../infra/station-activity.js'
import { mapRules } from '../map/config.js'
import type { AppServices } from '../types/api.js'
import { contractPorts } from './contract.service.js'
import { settleStationDeps } from './station-settlement.js'

/**
 * The map read model behind `GET /v1/map`.
 *
 * The response is assembled from readers. Each reader returns one part of the map (the stations,
 * the hubs, the asteroids, the reader's scan area, the week's cycler) for a `MapReadScope`. A
 * reader of the stations, the asteroids or the scan area sends one query that selects only the
 * columns it needs; the hubs are read from the game config and cost no query; the cycler is read in
 * a short transaction of its own (`readMapCycler`). `getMapSnapshot` runs them together, so the
 * cost of a map read does not grow with the number of rows. A new part of the map is one more
 * reader and one more field of the response.
 */

/**
 * Who reads the map, which part of it and when.
 *
 * - `playerId`: the reader, whose scans decide what each asteroid shows.
 * - `area`: the rectangle to read, bounds included, or `null` for the whole world.
 * - `at`: the injected clock's time of the request, whole epoch milliseconds, whose contract week
 *   gives the cycler.
 */
export type MapReadScope = {
  playerId: string
  area: MapBoundingBox | null
  at: number
}

/** The services a map reader may use. */
export type MapReadServices = Pick<AppServices, 'db' | 'catalog' | 'scannerRules'>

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
 * Reads the stations in the scope's area, each named after its owner and with its visual tier, in
 * one query that joins `players` and sums the built levels of the station's buildings in a
 * subquery (a building under construction is at level 0 and adds nothing). A station whose player
 * has not connected for a month is left out (`isActiveStation`).
 */
export const readMapStations: MapReader<MapStation[]> = async ({ db, catalog }, { area, at }) => {
  const rows = await db
    .select({
      id: stations.id,
      x: stations.x,
      y: stations.y,
      name: players.displayName,
      totalLevels: sql<number>`(select coalesce(sum(${stationBuildings.level}), 0)::int from ${stationBuildings} where ${stationBuildings.stationId} = ${stations.id})`,
    })
    .from(stations)
    .innerJoin(players, eq(players.id, stations.playerId))
    .where(and(isActiveStation(new Date(at), mapRules(catalog)), inArea(stations, area)))
  const tiers = catalog.config.buildings.station_tiers
  return rows.map(({ totalLevels, ...station }) => ({
    ...station,
    tier: stationTier([{ level: Number(totalLevels) }], tiers),
  }))
}

/**
 * Whether a point lies in the area, bounds included, like the `inArea` condition of the database
 * readers.
 *
 * @param point The position.
 * @param area The rectangle, or `null` for the whole world.
 * @returns `true` when the point is inside, or when there is no area.
 */
function isInArea(point: { x: number; y: number }, area: MapBoundingBox | null): boolean {
  return (
    area === null ||
    (point.x >= area.min_x &&
      point.x <= area.max_x &&
      point.y >= area.min_y &&
      point.y <= area.max_y)
  )
}

/**
 * Reads the trading hubs in the scope's area (decision D10), in the order of
 * `gameconfig/hubs.json`. Hubs are fixed map entities of the config, so the read sends no query.
 * Their stocks and prices are left to `GET /v1/hubs`.
 */
export const readMapHubs: MapReader<MapHub[]> = ({ catalog }, { area }) => {
  return Promise.resolve(
    catalog.config.hubs.hubs
      .filter((hub) => isInArea(hub, area))
      .map(({ id, name, operator, x, y }) => ({ id, name, operator, x, y })),
  )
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
 * the template's name, yield multiplier and composition. Both say whether the asteroid lies in the
 * reader's scan area.
 *
 * @param row The asteroid and the reader's scan of it.
 * @param templateById The asteroid templates of the config, by id.
 * @param scanArea The reader's scan area (`readMapScanArea`), or `null` without one.
 * @returns The map entry.
 */
export function toMapAsteroid(
  row: MapAsteroidRow,
  templateById: GameCatalog['asteroidTemplatesById'],
  scanArea: ScanArea | null,
): MapAsteroid {
  const inScanRange = scanArea !== null && isInScanArea(scanArea, row)
  if (row.scannedRemainingUnits === null || row.scannedAt === null) {
    return { id: row.id, x: row.x, y: row.y, is_scanned: false, in_scan_range: inScanRange }
  }

  const template = templateById.get(row.templateId)
  return {
    id: row.id,
    x: row.x,
    y: row.y,
    is_scanned: true,
    in_scan_range: inScanRange,
    name: template?.name,
    yield_multiplier: template?.yield_multiplier,
    composition: template?.composition,
    template_id: row.templateId,
    scanned_remaining_units: row.scannedRemainingUnits,
    scanned_at: row.scannedAt.toISOString(),
  }
}

/**
 * Reads the asteroids of the map (`isOnMap`) in the scope's area, with the reader's scan of each,
 * in one query that joins the reader's own scans (`scanned_asteroids` holds at most one row per
 * player and asteroid). `toMapAsteroid` turns each row into its map entry.
 */
export const readMapAsteroidRows: MapReader<MapAsteroidRow[]> = async (
  { db },
  { playerId, area },
) => {
  return db
    .select({
      id: asteroid.id,
      templateId: asteroid.templateId,
      x: asteroid.x,
      y: asteroid.y,
      scannedRemainingUnits: scannedAsteroids.remainingUnits,
      scannedAt: scannedAsteroids.scannedAt,
    })
    .from(asteroid)
    .leftJoin(
      scannedAsteroids,
      and(eq(scannedAsteroids.asteroidId, asteroid.id), eq(scannedAsteroids.playerId, playerId)),
    )
    .where(and(isOnMap(db), inArea(asteroid, area)))
}

/**
 * Reads the reader's scan area (decision D18): the position of their station and its built
 * scanner buildings (`ScannerRules`), in one query that left joins `station_buildings` to
 * `stations`, then `stationScanArea` of `@beltwork/domain`. The area does not depend on the
 * scope's `area`: the map body states it whole.
 *
 * The read takes no lock and does not settle the station, like the rest of the map. The levels it
 * sees are those of the station's last settle, so a scanner upgrade that has finished since then
 * shows on the map at the next settle (`GET /v1/station`, any station command, the station's wake
 * event). The scan itself settles first, so it is never refused for that lag; the range only
 * grows with the level (the config check `scan-range-grows`) and a built building is never
 * removed, so the map never marks in range an asteroid that the scan would refuse with
 * `scanner_required` or `out_of_range`.
 *
 * @returns The scan area, or `null` when the reader has no station or no built scanner.
 */
export const readMapScanArea: MapReader<ScanArea | null> = async (
  { db, scannerRules },
  { playerId },
) => {
  const rows = await db
    .select({
      x: stations.x,
      y: stations.y,
      buildingType: stationBuildings.buildingType,
      level: stationBuildings.level,
    })
    .from(stations)
    .leftJoin(
      stationBuildings,
      and(
        eq(stationBuildings.stationId, stations.id),
        inArray(stationBuildings.buildingType, [...scannerRules.rangeScaling.keys()]),
        gte(stationBuildings.level, 1),
      ),
    )
    .where(eq(stations.playerId, playerId))
  const [station] = rows
  if (!station) {
    return null
  }
  const buildings = rows.flatMap(({ buildingType, level }) =>
    buildingType === null || level === null ? [] : [{ buildingType, level }],
  )
  return stationScanArea({ position: { x: station.x, y: station.y }, buildings }, scannerRules)
}

/**
 * Stores or refreshes a player's scan of an asteroid of the map (`POST /v1/asteroids/:id/scan`)
 * with the use case `scanAsteroid` (decision D18) on the Drizzle adapters, at the clock time.
 *
 * @param services Application services.
 * @param playerId The player who scans.
 * @param asteroidId The asteroid to scan.
 * @returns The stored scan.
 * @throws AsteroidScanError `station_not_found`, `asteroid_not_found` (the map shows no such
 *   asteroid), `scanner_required` or `out_of_range`.
 */
export function scanAsteroidForPlayer(
  services: AppServices,
  playerId: string,
  asteroidId: string,
): Promise<AsteroidScanResponse> {
  return scanAsteroid(
    {
      ...settleStationDeps(services),
      asteroidScans: new DrizzleAsteroidScans(),
      scannerRules: services.scannerRules,
    },
    { playerId, asteroidId, at: services.clock.now().getTime() },
  )
}

/**
 * The cycler of a contract week as the map body states it: the week's id and times and the stored
 * path, without a position (`mapCyclerSchema`).
 *
 * @param week The stored week.
 * @returns The map's cycler.
 */
export function toMapCycler(week: StoredContractWeek): MapCycler {
  return {
    week_id: week.id,
    opens_at: new Date(week.opensAt).toISOString(),
    closes_at: new Date(week.closesAt).toISOString(),
    path: {
      entry: { x: week.path.entry.x, y: week.path.entry.y },
      exit: { x: week.path.exit.x, y: week.path.exit.y },
    },
  }
}

/**
 * Reads the Aldrin Cycler of the contract week that contains the scope's `at` (ADR-0011, sections 2
 * and 6) with `currentContractWeek`, as the contract routes do: it reads the week's row without a
 * lock, and only when the week has no row yet does it create the week with its path and its
 * contracts (`ensureContractWeek`), in a transaction of its own. So the cycler of a new week shows on
 * the map as soon as one player looks, with the worker stopped, and every other read writes nothing.
 * The path is stored on the week's row and never changes, so the read needs no lock. The `area` of
 * the scope does not cut the cycler: it crosses the whole map.
 *
 * @returns The cycler, or `null` when the week has no row and a later week has one, which only a
 *   server whose clock is behind another's can meet.
 */
export const readMapCycler: MapReader<MapCycler | null> = async (services, { at }) => {
  const week = await currentContractWeek(
    contractPorts(services),
    contractWeekRulesFromCatalog(services.catalog),
    at,
  )
  return week === null ? null : toMapCycler(week)
}

/** The scan area as the map body states it. */
function toMapScanArea(area: ScanArea): MapScanArea {
  return { x: area.center.x, y: area.center.y, range_units: area.rangeUnits }
}

/**
 * Reads the map for a player: the world bounds from the config, the stations, hubs and asteroids
 * of the scope's area, the reader's scan area, which marks each asteroid `in_scan_range`, and the
 * cycler of the week of the scope's `at`. It runs one query for each of the stations, the
 * asteroids and the scan area and one short transaction for the cycler (the hubs come from the
 * config), and takes no lock. It writes nothing, except the creation of the current contract week
 * when that week has no row yet (`readMapCycler`).
 *
 * @param services The database and the game config.
 * @param scope The reader, the area to read and the clock time.
 * @returns The `GET /v1/map` body.
 */
export async function getMapSnapshot(
  services: MapReadServices,
  scope: MapReadScope,
): Promise<MapSnapshotResponse> {
  const { worldBounds } = mapRules(services.catalog)
  const [mapStations, mapHubs, asteroidRows, scanArea, cycler] = await Promise.all([
    readMapStations(services, scope),
    readMapHubs(services, scope),
    readMapAsteroidRows(services, scope),
    readMapScanArea(services, scope),
    readMapCycler(services, scope),
  ])

  return {
    world_bounds: {
      min_x: worldBounds.minX,
      max_x: worldBounds.maxX,
      min_y: worldBounds.minY,
      max_y: worldBounds.maxY,
    },
    stations: mapStations,
    hubs: mapHubs,
    asteroids: asteroidRows.map((row) =>
      toMapAsteroid(row, services.catalog.asteroidTemplatesById, scanArea),
    ),
    scan_area: scanArea === null ? null : toMapScanArea(scanArea),
    cycler,
  }
}
