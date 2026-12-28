import type { StationSnapshotResponse } from '@beltwork/contracts'
import { constructionCost, constructionDurationMs, type ResourceQuantities } from '@beltwork/domain'
import type { FastifyInstance } from 'fastify'
import { db } from '../db/client.js'
import { stationBuildings, stationInventory } from '../db/schema.js'
import { testGameCatalog } from './testGameConfig.js'

/** Free in every test that places mining docks in slot 1. */
export const TEST_STORAGE_SLOT = 2

/** Free in every test that places mining docks in slot 1 and storage in slot 2. */
export const TEST_REACTOR_SLOT = 3

/** Through `GET /v1/station`, which also creates the station of a new player. */
export async function readTestStationId(app: FastifyInstance, cookie: string): Promise<string> {
  const response = await app.inject({ method: 'GET', url: '/v1/station', headers: { cookie } })
  if (response.statusCode !== 200) {
    throw new Error(`reading the station failed with ${response.statusCode}: ${response.body}`)
  }
  return response.json<StationSnapshotResponse>().id
}

/**
 * Built and idle, without the build command: no cost, no construction time, no prerequisite, no
 * settle.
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

/** On the station of a session ({@link insertBuilding}). */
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
 * A station without storage is over capacity with its starting kit, and a mining launch is then
 * refused (ADR-0007, section 8).
 */
export async function buildStorage(
  app: FastifyInstance,
  cookie: string,
  slotIndex: number = TEST_STORAGE_SLOT,
): Promise<void> {
  await placeBuilding(app, cookie, 'storage', slotIndex)
}

/** Inserts the rows it lacks. */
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

/**
 * A station without a generator is refused a mining launch while
 * `station_constraints.launch_power_check` is on (ADR-0007, section 10).
 */
export async function buildReactor(
  app: FastifyInstance,
  cookie: string,
  slotIndex: number = TEST_REACTOR_SLOT,
): Promise<void> {
  await placeBuilding(app, cookie, 'fusion_reactor', slotIndex)
}

/**
 * What a bare test station needs before its first mining launch besides the docks: storage for the
 * starting kit and a reactor for the power of the docks.
 */
export async function buildLaunchSupport(app: FastifyInstance, cookie: string): Promise<void> {
  await buildStorage(app, cookie)
  await buildReactor(app, cookie)
}

/**
 * Pays for every upgrade a test of another feature makes. Water is left out: a different amount
 * would move the instant the life support and the reactor run dry.
 */
export const TEST_UPGRADE_FUNDS: Readonly<Record<string, number>> = {
  metals: 100_000,
  conductors: 100_000,
  carbon_materials: 100_000,
}

/**
 * From the construction rules of the domain. The upgrade route tests check hand-computed values
 * instead.
 */
export function testConstruction(
  buildingType: string,
  level: number,
  speed = 1,
): { cost: ResourceQuantities; durationMs: number } {
  const definition = testGameCatalog.buildingsById.get(buildingType)
  if (!definition) {
    throw new Error(`the test catalog has no building ${buildingType}`)
  }
  return {
    cost: constructionCost(definition, level),
    durationMs: constructionDurationMs(definition, level, speed),
  }
}
