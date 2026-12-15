import type { StationSnapshotResponse } from '@beltwork/contracts'
import type { FastifyInstance } from 'fastify'
import { db } from '../db/client.js'
import { stationBuildings, stationInventory } from '../db/schema.js'

/**
 * The slot that {@link buildStorage} uses by default: free in every test that places mining docks
 * in slot 1.
 */
export const TEST_STORAGE_SLOT = 2

/**
 * Reads the id of the station of a session through `GET /v1/station`, which also creates the
 * station of a new player.
 *
 * @param app The test server.
 * @param cookie The session cookie pair of the player.
 * @returns The station id.
 * @throws Error when the read fails.
 */
export async function readTestStationId(app: FastifyInstance, cookie: string): Promise<string> {
  const response = await app.inject({ method: 'GET', url: '/v1/station', headers: { cookie } })
  if (response.statusCode !== 200) {
    throw new Error(`reading the station failed with ${response.statusCode}: ${response.body}`)
  }
  return response.json<StationSnapshotResponse>().id
}

/**
 * Inserts a built, idle building on a station, without the build command: no cost, no
 * construction time, no prerequisite, no settle. Tests of other features use it to give a station
 * the buildings they need; the build route has its own tests (`routes/station-build.routes.test.ts`).
 *
 * @param stationId The station.
 * @param buildingType Building id in `buildings.json`.
 * @param slotIndex The slot, free on the station.
 * @param level The built level, at least 1.
 * @returns The id of the new building.
 */
export async function insertBuilding(
  stationId: string,
  buildingType: string,
  slotIndex: number,
  level = 1,
): Promise<string> {
  const [row] = await db
    .insert(stationBuildings)
    .values({ stationId, buildingType, slotIndex, level, status: 'idle' })
    .returning({ id: stationBuildings.id })
  if (!row) {
    throw new Error(`placing ${buildingType} in slot ${slotIndex} inserted no row`)
  }
  return row.id
}

/**
 * Places a built, idle building on the station of a session ({@link insertBuilding}), reading the
 * station id with `GET /v1/station` first.
 *
 * @param app The test server.
 * @param cookie The session cookie pair of the player.
 * @param buildingType Building id in `buildings.json`.
 * @param slotIndex The slot, free on the station.
 * @param level The built level, at least 1.
 * @returns The id of the new building.
 */
export async function placeBuilding(
  app: FastifyInstance,
  cookie: string,
  buildingType: string,
  slotIndex: number,
  level = 1,
): Promise<string> {
  return insertBuilding(await readTestStationId(app, cookie), buildingType, slotIndex, level)
}

/**
 * Places built storage on the station of a session ({@link placeBuilding}). A station without
 * storage has no capacity, so its starting kit puts it over capacity, and a mining launch is
 * refused with `storage_full` (ADR-0007, section 8). Tests that launch a rig place storage first.
 *
 * @param app The test server.
 * @param cookie The session cookie pair of the player.
 * @param slotIndex The slot to place it in.
 */
export async function buildStorage(
  app: FastifyInstance,
  cookie: string,
  slotIndex: number = TEST_STORAGE_SLOT,
): Promise<void> {
  await placeBuilding(app, cookie, 'storage', slotIndex)
}

/**
 * Sets amounts of the inventory of a station, inserting the rows it lacks.
 *
 * @param stationId The station.
 * @param amounts Whole units per resource key.
 */
export async function setStationInventory(
  stationId: string,
  amounts: Readonly<Record<string, number>>,
): Promise<void> {
  for (const [resourceKey, amount] of Object.entries(amounts)) {
    await db
      .insert(stationInventory)
      .values({ stationId, resourceKey, amount })
      .onConflictDoUpdate({
        target: [stationInventory.stationId, stationInventory.resourceKey],
        set: { amount },
      })
  }
}
