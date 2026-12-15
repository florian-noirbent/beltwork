import { apiRoutes } from '@beltwork/contracts'
import { callRoute } from '../../api/contractClient'
import type { MapArea, MapSnapshot, StationSnapshot } from '../../types/app'
import { toMapSnapshot, toStationSnapshot } from './snapshotMapping'

/**
 * Station, mining and map calls of the web app. Each one sends the request of its route contract,
 * parses the response with the contract's schema (see `api/contractClient.ts` for the errors they
 * throw) and maps the body to the view models of `types/app.ts`.
 */

/** Loads the player's station. */
export async function fetchStationSnapshot(): Promise<StationSnapshot> {
  return toStationSnapshot(await callRoute(apiRoutes.station.getStation))
}

/**
 * Builds a building in an empty slot.
 *
 * @param buildingType The building type id.
 * @param slotIndex The slot, from 1.
 * @returns The station after the build.
 */
export async function createStationBuilding(
  buildingType: string,
  slotIndex: number,
): Promise<StationSnapshot> {
  return toStationSnapshot(
    await callRoute(apiRoutes.station.createBuilding, {
      body: { building_type: buildingType, slot_index: slotIndex },
    }),
  )
}

/**
 * Starts the upgrade of a building.
 *
 * @param buildingId The building to upgrade.
 * @returns The station after the request.
 */
export async function upgradeStationBuilding(buildingId: string): Promise<StationSnapshot> {
  return toStationSnapshot(
    await callRoute(apiRoutes.station.upgradeBuilding, {
      params: { buildingId },
      body: { action: 'upgrade' },
    }),
  )
}

/**
 * Sends a mining rig to an asteroid.
 *
 * @param asteroidId The target asteroid.
 * @returns The station after the request.
 */
export async function startMiningOperation(asteroidId: string): Promise<StationSnapshot> {
  return toStationSnapshot(
    await callRoute(apiRoutes.mining.startOperation, { body: { asteroid_id: asteroidId } }),
  )
}

/**
 * Recalls a rig that is flying out or mining.
 *
 * @param operationId The operation to recall.
 * @returns The station after the request.
 */
export async function recallMiningOperation(operationId: string): Promise<StationSnapshot> {
  return toStationSnapshot(
    await callRoute(apiRoutes.mining.recallOperation, {
      params: { operationId },
      body: { action: 'recall' },
    }),
  )
}

/**
 * Loads the world bounds, stations and asteroids of the map.
 *
 * @param area The rectangle to load, in integer map units, bounds included. Without it, the whole
 *   world. `worldBounds` in the result is always the whole world.
 * @returns The map view model.
 */
export async function fetchMapSnapshot(area?: MapArea): Promise<MapSnapshot> {
  return toMapSnapshot(
    await callRoute(apiRoutes.map.getMap, {
      query: { bbox: area ? toBoundingBoxParameter(area) : undefined },
    }),
  )
}

/**
 * Writes an area as the `bbox` query parameter of `GET /v1/map` (`mapBoundingBoxSchema`):
 * `min_x,min_y,max_x,max_y`.
 *
 * @param area The rectangle to load.
 * @returns The parameter value, such as `0,0,2500,2500`.
 */
function toBoundingBoxParameter(area: MapArea): string {
  return [area.minX, area.minY, area.maxX, area.maxY].join(',')
}

/**
 * Stores or refreshes the player's scan of an asteroid. The caller reloads the map to show it.
 *
 * @param asteroidId The asteroid to scan.
 */
export async function scanAsteroid(asteroidId: string): Promise<void> {
  await callRoute(apiRoutes.map.scanAsteroid, { params: { id: asteroidId } })
}
