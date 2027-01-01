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
import {
  asteroidOccupiedUntil,
  stationScanArea,
  stationTier,
  type AsteroidVisit,
  type ScanArea,
} from '@beltwork/domain'
import type { GameCatalog } from '@beltwork/game-config'
import { and, between, eq, gte, inArray, isNotNull, isNull, or, sql } from 'drizzle-orm'
import { contractWeekRulesFromCatalog } from '../application/contract/contract-rules.js'
import { currentContractWeek } from '../application/contract/current-contract-week.js'
import type { StoredContractWeek } from '../application/ports/contract-repository.js'
import { scanAsteroid } from '../application/scan-asteroid.js'
import { toStationPlace } from '../application/station-place.js'
import {
  asteroid,
  helpRequests,
  miningOperations,
  players,
  scannedAsteroids,
  stationBuildings,
  stations,
} from '../db/schema.js'
import { DrizzleAsteroidScans } from '../infra/asteroid-scans.js'
import { readAsteroidVisits } from '../infra/asteroid-visits.js'
import { isOnMap } from '../infra/map-asteroids.js'
import {
  isOpenHelpRequestOfStation,
  openHelpRequestColumns,
  toOpenHelpRequest,
} from '../infra/open-help-request.js'
import { isActiveStation } from '../infra/station-activity.js'
import {
  driftingStationFromRow,
  stationPlaceColumns,
  storedStationPositionAt,
} from '../infra/station-position.js'
import { mapRules } from '../map/config.js'
import type { AppServices } from '../types/api.js'
import { contractPorts } from './contract.service.js'
import { settleStationDeps } from './station-settlement.js'

/**
 * The map read model behind `GET /v1/map`. Each reader returns one part of the map for a
 * `MapReadScope` with one query at most, so the number of queries does not grow with the number of
 * rows.
 */

/** `area` includes its bounds, and `null` is the whole world. */
type MapReadScope = {
  playerId: string
  area: MapBoundingBox | null
  at: number
}

export type MapReadServices = Pick<AppServices, 'db' | 'catalog' | 'scannerRules'>

type MapReader<Part> = (services: MapReadServices, scope: MapReadScope) => Promise<Part>

/** Leaves out the parked stations outside the area. Where a drifting one is, only its row tells. */
function mayBeInArea(area: MapBoundingBox | null) {
  return area === null
    ? undefined
    : or(
        isNotNull(stations.courseToX),
        and(
          between(stations.x, area.min_x, area.max_x),
          between(stations.y, area.min_y, area.max_y),
        ),
      )
}

/**
 * A station whose player has not connected for a month is left out (`isActiveStation`). A building
 * under construction is at level 0 and adds nothing to the visual tier.
 */
const readMapStations: MapReader<MapStation[]> = async ({ db, catalog }, { area, at }) => {
  const rows = await db
    .select({
      id: stations.id,
      ...stationPlaceColumns,
      name: players.displayName,
      helpRequest: openHelpRequestColumns,
      totalLevels: sql<number>`(select coalesce(sum(${stationBuildings.level}), 0)::int from ${stationBuildings} where ${stationBuildings.stationId} = ${stations.id})`,
    })
    .from(stations)
    .innerJoin(players, eq(players.id, stations.playerId))
    .leftJoin(helpRequests, isOpenHelpRequestOfStation(at))
    .where(and(isActiveStation(new Date(at), mapRules(catalog)), mayBeInArea(area)))
  const tiers = catalog.config.buildings.station_tiers
  return rows
    .filter((row) => isInArea(storedStationPositionAt(row, at), area))
    .map((row) => ({
      id: row.id,
      ...toStationPlace(driftingStationFromRow(row)),
      name: row.name,
      tier: stationTier([{ level: Number(row.totalLevels) }], tiers),
      help_request: row.helpRequest && toOpenHelpRequest(row.helpRequest),
    }))
}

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
 * Hubs come from the config, so the read sends no query. Their stocks and prices are left to `GET
 * /v1/hubs`.
 */
export const readMapHubs: MapReader<MapHub[]> = ({ catalog }, { area }) => {
  return Promise.resolve(
    catalog.config.hubs.hubs
      .filter((hub) => isInArea(hub, area))
      .map(({ id, name, operator, x, y }) => ({ id, name, operator, x, y })),
  )
}

export type MapAsteroidRow = {
  id: string
  x: number
  y: number
  positionedAt: Date
  driftX: number
  driftY: number
  templateId: string
  scannedRemainingUnits: number | null
  scannedAt: Date | null
}

/** An asteroid the reader has not scanned shows its course only. */
export function toMapAsteroid(
  row: MapAsteroidRow,
  templateById: GameCatalog['asteroidTemplatesById'],
  occupiedUntil: number | null,
): MapAsteroid {
  const course = {
    id: row.id,
    x: row.x,
    y: row.y,
    positioned_at: row.positionedAt.toISOString(),
    drift: { x: row.driftX, y: row.driftY },
    occupied_until: occupiedUntil === null ? null : new Date(occupiedUntil).toISOString(),
  }
  if (row.scannedRemainingUnits === null || row.scannedAt === null) {
    return { ...course, is_scanned: false }
  }

  const template = templateById.get(row.templateId)
  return {
    ...course,
    is_scanned: true,
    name: template?.name,
    yield_multiplier: template?.yield_multiplier,
    composition: template?.composition,
    template_id: row.templateId,
    scanned_remaining_units: row.scannedRemainingUnits,
    scanned_at: row.scannedAt.toISOString(),
  }
}

/** The asteroids drift, so they are read whole, whatever the area, and the client places them. */
const readMapAsteroidRows: MapReader<MapAsteroidRow[]> = async ({ db }, { playerId }) => {
  return db
    .select({
      id: asteroid.id,
      templateId: asteroid.templateId,
      x: asteroid.x,
      y: asteroid.y,
      positionedAt: asteroid.createdAt,
      driftX: asteroid.driftX,
      driftY: asteroid.driftY,
      scannedRemainingUnits: scannedAsteroids.remainingUnits,
      scannedAt: scannedAsteroids.scannedAt,
    })
    .from(asteroid)
    .leftJoin(
      scannedAsteroids,
      and(eq(scannedAsteroids.asteroidId, asteroid.id), eq(scannedAsteroids.playerId, playerId)),
    )
    .where(isOnMap(db))
}

/**
 * At the asteroids that rigs are out to, whether their stations are settled or not. A rig that is
 * home counts too: it may have kept another one away whose station is not settled yet.
 */
const readMapVisits: MapReader<ReadonlyMap<string, readonly AsteroidVisit[]>> = ({ db }) =>
  readAsteroidVisits(
    db,
    inArray(
      miningOperations.asteroidId,
      db
        .select({ asteroidId: miningOperations.asteroidId })
        .from(miningOperations)
        .where(isNull(miningOperations.completedAt)),
    ),
  )

/**
 * It does not settle the station, so a scanner upgrade that has finished since the last settle
 * shows at the next one.
 */
const readMapScanArea: MapReader<ScanArea | null> = async (
  { db, scannerRules },
  { playerId, at },
) => {
  const rows = await db
    .select({
      ...stationPlaceColumns,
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
  return stationScanArea(
    { position: storedStationPositionAt(station, at), buildings },
    scannerRules,
  )
}

export function scanAsteroidForPlayer(
  services: AppServices,
  playerId: string,
  asteroidId: string,
): Promise<AsteroidScanResponse> {
  return scanAsteroid(
    {
      ...settleStationDeps(services),
      asteroidScans: new DrizzleAsteroidScans(mapRules(services.catalog).worldBounds),
      scannerRules: services.scannerRules,
    },
    { playerId, asteroidId, at: services.clock.now().getTime() },
  )
}

/** Without a position. */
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
 * Creates the week when it has no row yet, so the cycler of a new week shows even with the worker
 * stopped. The scope's `area` does not cut the cycler: it crosses the whole map.
 */
const readMapCycler: MapReader<MapCycler | null> = async (services, { at }) => {
  const week = await currentContractWeek(
    contractPorts(services),
    contractWeekRulesFromCatalog(services.catalog),
    at,
  )
  return week === null ? null : toMapCycler(week)
}

function toMapScanArea(area: ScanArea): MapScanArea {
  return { x: area.center.x, y: area.center.y, range_units: area.rangeUnits }
}

/**
 * Takes no lock, and writes nothing except a contract week that has no row yet (`readMapCycler`).
 */
export async function getMapSnapshot(
  services: MapReadServices,
  scope: MapReadScope,
): Promise<MapSnapshotResponse> {
  const { worldBounds } = mapRules(services.catalog)
  const [mapStations, mapHubs, asteroidRows, visits, scanArea, cycler] = await Promise.all([
    readMapStations(services, scope),
    readMapHubs(services, scope),
    readMapAsteroidRows(services, scope),
    readMapVisits(services, scope),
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
      toMapAsteroid(
        row,
        services.catalog.asteroidTemplatesById,
        asteroidOccupiedUntil(visits.get(row.id) ?? [], scope.at),
      ),
    ),
    scan_area: scanArea === null ? null : toMapScanArea(scanArea),
    cycler,
  }
}
