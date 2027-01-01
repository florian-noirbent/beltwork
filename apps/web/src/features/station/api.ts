import { apiRoutes, type StationProfileResponse } from '@beltwork/contracts'
import { callRoute } from '../../api/contractClient'
import type {
  MapArea,
  MapCoordinates,
  MapShip,
  MapSnapshot,
  MapStationUpdate,
  ProductionOrder,
  StationSnapshot,
} from '../../types/app'
import { toMapShip, toMapSnapshot, toStationSnapshot, toStationUpdate } from './snapshotMapping'

/** Station, production, mining and map calls, mapped to the view models of `types/app.ts`. */

export async function fetchStationSnapshot(): Promise<StationSnapshot> {
  return toStationSnapshot(await callRoute(apiRoutes.station.getStation))
}

/** With `queue`, the player chose to wait behind the running job. */
export async function createStationBuilding(
  buildingType: string,
  slotIndex: number,
  queue: boolean,
): Promise<StationSnapshot> {
  return toStationSnapshot(
    await callRoute(apiRoutes.station.createBuilding, {
      body: { building_type: buildingType, slot_index: slotIndex, queue },
    }),
  )
}

export async function upgradeStationBuilding(
  buildingId: string,
  queue: boolean,
): Promise<StationSnapshot> {
  return toStationSnapshot(
    await callRoute(apiRoutes.station.updateBuilding, {
      params: { buildingId },
      body: { action: 'upgrade', queue },
    }),
  )
}

/** The API gives the full cost back. */
export async function cancelStationConstruction(buildingId: string): Promise<StationSnapshot> {
  return toStationSnapshot(
    await callRoute(apiRoutes.station.updateBuilding, {
      params: { buildingId },
      body: { action: 'cancel' },
    }),
  )
}

/** What stands in the slot takes the building's old one. */
export async function moveStationBuilding(
  buildingId: string,
  slotIndex: number,
): Promise<StationSnapshot> {
  return toStationSnapshot(
    await callRoute(apiRoutes.station.updateBuilding, {
      params: { buildingId },
      body: { action: 'move', slot_index: slotIndex },
    }),
  )
}

/** The API gives the full cost back. */
export async function cancelWaitingBuild(jobId: string): Promise<StationSnapshot> {
  return toStationSnapshot(
    await callRoute(apiRoutes.station.cancelWaitingBuild, { params: { jobId } }),
  )
}

/** Throws goods away. Nothing comes back for them. */
export async function discardGoods(resourceKey: string, amount: number): Promise<StationSnapshot> {
  return toStationSnapshot(
    await callRoute(apiRoutes.station.discardGoods, {
      body: { resource_key: resourceKey, amount },
    }),
  )
}

/**
 * Refused while the building has a running or blocked job. A start is never refused for missing
 * inputs: the job then shows as `blocked`.
 */
export async function startProduction(
  buildingId: string,
  order: ProductionOrder,
): Promise<StationSnapshot> {
  return toStationSnapshot(
    await callRoute(apiRoutes.production.startProduction, {
      params: { buildingId },
      body:
        order.mode === 'batch'
          ? { blueprint_id: order.blueprintId, mode: 'batch', batch_count: order.batchCount }
          : { blueprint_id: order.blueprintId, mode: 'continuous' },
    }),
  )
}

/**
 * Stops the job, or clears a completed one. The inputs of a running cycle come back to the
 * inventory.
 */
export async function stopProduction(buildingId: string): Promise<StationSnapshot> {
  return toStationSnapshot(
    await callRoute(apiRoutes.production.stopProduction, { params: { buildingId } }),
  )
}

/** With `queue`, the player chose to wait for a rig. */
export async function startMiningOperation(
  asteroidId: string,
  queue: boolean,
): Promise<StationSnapshot> {
  return toStationSnapshot(
    await callRoute(apiRoutes.mining.startOperation, { body: { asteroid_id: asteroidId, queue } }),
  )
}

export async function cancelWaitingTrip(tripId: string): Promise<StationSnapshot> {
  return toStationSnapshot(
    await callRoute(apiRoutes.mining.cancelWaitingTrip, { params: { tripId } }),
  )
}

export async function recallMiningOperation(operationId: string): Promise<StationSnapshot> {
  return toStationSnapshot(
    await callRoute(apiRoutes.mining.recallOperation, {
      params: { operationId },
      body: { action: 'recall' },
    }),
  )
}

/** Sends the station to a place on the map, or parks it with the place where it is. */
export async function setStationCourse(target: MapCoordinates): Promise<StationSnapshot> {
  return toStationSnapshot(
    await callRoute(apiRoutes.station.setCourse, {
      body: { x: Math.round(target.x), y: Math.round(target.y) },
    }),
  )
}

export async function fetchMapSnapshot(area?: MapArea): Promise<MapSnapshot> {
  return toMapSnapshot(
    await callRoute(apiRoutes.map.getMap, {
      query: { bbox: area ? toBoundingBoxParameter(area) : undefined },
    }),
  )
}

/** The other players' ships at a read of the API. `cursor` asks it for what changed since. */
/** `stationPlaces` holds every other station as of the cursor. */
export type MapShipsState = {
  cursor: string
  ships: MapShip[]
  stationPlaces: MapStationUpdate[]
}

/**
 * The other players' ships that are away, and where their stations are. With the state of an earlier read, the API sends only what
 * changed since, or everything again when that read is too old.
 */
export async function fetchMapShips(
  previous: MapShipsState | null,
  nowMs = Date.now(),
): Promise<MapShipsState> {
  const answer = await callRoute(apiRoutes.map.getMapShips, {
    query: { since: previous?.cursor },
  })
  const base = answer.is_full ? null : previous
  return {
    cursor: answer.cursor,
    ships: replaceById(base?.ships ?? [], answer.ships.map(toMapShip)).filter(
      (ship) => ship.homeAtMs > nowMs,
    ),
    stationPlaces: replaceById(base?.stationPlaces ?? [], answer.stations.map(toStationUpdate)),
  }
}

function replaceById<Row extends { id: string }>(rows: Row[], changed: Row[]): Row[] {
  return [...new Map([...rows, ...changed].map((row) => [row.id, row])).values()]
}

/** `min_x,min_y,max_x,max_y` */
function toBoundingBoxParameter(area: MapArea): string {
  return [area.minX, area.minY, area.maxX, area.maxY].join(',')
}

/** The caller reloads the map to show the scan. */
export async function scanAsteroid(asteroidId: string): Promise<void> {
  await callRoute(apiRoutes.map.scanAsteroid, { params: { id: asteroidId } })
}

/** The owner of a station of the map. */
export function fetchStationProfile(stationId: string): Promise<StationProfileResponse> {
  return callRoute(apiRoutes.map.getStationProfile, { params: { id: stationId } })
}
