import { and, eq } from 'drizzle-orm'
import { db, pool } from '../db/client.js'
import { asteroid, domainEvents, stationBuildings } from '../db/schema.js'
import { STATION_WAKE_EVENT_TYPE } from '../application/ports/station-wake-schedule.js'
import { startMiningOperationForPlayer } from '../services/mining.service.js'
import type { AppServices } from '../types/api.js'
import { TEST_CLOCK_START } from './testClock.js'

export type TestMiningStation = {
  playerId: string
  stationId: string
  docksBuildingId: string
}

let stationCounter = 0

/**
 * Mining docks at level 1 (one rig) and a fusion reactor, simulated up to `TEST_CLOCK_START`. There
 * is no water, so the reactor gives its dry baseline, which carries the launch power check
 * (ADR-0007, section 10). Each call uses new ids.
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

/** Not depleted. */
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
      isDepleted: false,
    })
    .returning({ id: asteroid.id })
  return row.id
}

/**
 * A launch needs a scan. The row is written directly, without the scan checks of the route (a built
 * scanner, the range).
 */
export async function recordScan(stationId: string, asteroidId: string): Promise<void> {
  await pool.query(
    `insert into scanned_asteroids (player_id, asteroid_id, remaining_units, scanned_at, updated_at)
     select s.player_id, a.id, a.remaining_units, $3, $3
     from stations s, asteroid a where s.id = $1 and a.id = $2
     on conflict (player_id, asteroid_id)
     do update set remaining_units = excluded.remaining_units, scanned_at = excluded.scanned_at,
       updated_at = excluded.updated_at`,
    [stationId, asteroidId, TEST_CLOCK_START],
  )
}

/** Returns the operation and the station's wake row, which is due at the arrival. */
export async function launchRig(
  services: AppServices,
  station: TestMiningStation,
  asteroidId: string,
) {
  await recordScan(station.stationId, asteroidId)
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

export async function selectAsteroidUnits(asteroidId: string) {
  const [row] = await db
    .select({ remainingUnits: asteroid.remainingUnits, isDepleted: asteroid.isDepleted })
    .from(asteroid)
    .where(eq(asteroid.id, asteroidId))
  return row
}
