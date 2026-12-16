import { and, eq } from 'drizzle-orm'
import { db, pool } from '../db/client.js'
import { asteroid, domainEvents, stationBuildings } from '../db/schema.js'
import { STATION_WAKE_EVENT_TYPE } from '../application/ports/station-wake-schedule.js'
import { startMiningOperationForPlayer } from '../services/mining.service.js'
import type { AppServices } from '../types/api.js'
import { TEST_CLOCK_START } from './testClock.js'

/** A seeded station with mining docks at level 1 (one rig) and a fusion reactor without water. */
export type TestMiningStation = {
  playerId: string
  stationId: string
  docksBuildingId: string
}

let stationCounter = 0

/**
 * Inserts a player and a station with mining docks at level 1 (one rig) and a fusion reactor in
 * slot 2, simulated up to `TEST_CLOCK_START`. The station holds no water, so the reactor gives its
 * dry baseline, which carries the launch power check of ADR-0007, section 10. Each call uses new
 * ids, so a test may seed several stations.
 *
 * @param x Station position.
 * @param y Station position.
 * @returns The ids of the player, station and docks.
 */
export async function seedMiningStation(x: number, y: number): Promise<TestMiningStation> {
  stationCounter += 1
  const suffix = String(stationCounter).padStart(12, '0')
  const playerId = `00000000-0000-0000-0001-${suffix}`
  const stationId = `00000000-0000-0000-0002-${suffix}`
  await pool.query(
    `insert into players (id, display_name, auth_type) values ($1, 'Miner', 'guest')`,
    [playerId],
  )
  await pool.query(
    `insert into stations (id, player_id, x, y, spawned_at, last_simulated_at)
     values ($1, $2, $3, $4, $5, $5)`,
    [stationId, playerId, x, y, TEST_CLOCK_START],
  )
  const [docks] = await db
    .insert(stationBuildings)
    .values({ stationId, slotIndex: 1, buildingType: 'mining_docks', level: 1 })
    .returning({ id: stationBuildings.id })
  await db
    .insert(stationBuildings)
    .values({ stationId, slotIndex: 2, buildingType: 'fusion_reactor', level: 1 })
  return { playerId, stationId, docksBuildingId: docks.id }
}

/**
 * Inserts a `common_chondrite` asteroid that is not depleted.
 *
 * @param x Asteroid position.
 * @param y Asteroid position.
 * @param remainingUnits Units on the asteroid. Defaults to 1000.
 * @returns Id of the asteroid.
 */
export async function insertMiningAsteroid(
  x: number,
  y: number,
  remainingUnits = 1_000,
): Promise<string> {
  const [row] = await db
    .insert(asteroid)
    .values({
      templateId: 'common_chondrite',
      x,
      y,
      remainingUnits,
      seed: `mining-fixture-${x}-${y}`,
      isDepleted: false,
    })
    .returning({ id: asteroid.id })
  return row.id
}

/**
 * Launches the station's rig at the services' clock time and returns the operation and the event
 * that will bring it to the asteroid: the station's wake row, due at the arrival. Since roadmap
 * item `P5-09` the station simulation ends the phases of an operation, and the wake row is due at
 * the station's wake instant (`nextWakeAt`), which for a station with nothing else under way is
 * the arrival, a change of a term that is not quiet.
 *
 * @param services Application services.
 * @param station Station whose rig is launched. It must have no other active operation, and
 *   nothing else that changes before the arrival.
 * @param asteroidId Asteroid to mine.
 * @returns The operation id, and the wake event's id and due time (the arrival).
 */
export async function launchRig(
  services: AppServices,
  station: TestMiningStation,
  asteroidId: string,
) {
  const snapshot = await startMiningOperationForPlayer(services, station.playerId, { asteroidId })
  const operation = snapshot.active_mining_operations[0]
  if (!operation) {
    throw new Error('launch created no operation')
  }
  const [arrival] = await db
    .select({ id: domainEvents.id, dueAt: domainEvents.dueAt })
    .from(domainEvents)
    .where(
      and(
        eq(domainEvents.stationId, station.stationId),
        eq(domainEvents.eventType, STATION_WAKE_EVENT_TYPE),
      ),
    )
  if (!arrival || arrival.dueAt.toISOString() !== operation.phase_finish_at) {
    throw new Error('the launch left no wake row due at the arrival')
  }
  return { operationId: operation.id, arrival }
}

/**
 * Reads an asteroid's units and depletion flag.
 *
 * @param asteroidId Asteroid.
 * @returns The row's `remaining_units` and `is_depleted`.
 */
export async function selectAsteroidUnits(asteroidId: string) {
  const [row] = await db
    .select({ remainingUnits: asteroid.remainingUnits, isDepleted: asteroid.isDepleted })
    .from(asteroid)
    .where(eq(asteroid.id, asteroidId))
  return row
}
