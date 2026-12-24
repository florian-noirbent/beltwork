import {
  distanceUnits,
  findNearestPointWithFallback,
  stationSpawnBounds,
  stationSpawnRules,
  type DistanceRule,
  type Point,
  type WorldBounds,
} from '@beltwork/domain'
import { and, eq, not } from 'drizzle-orm'
import type { StationJournalRecord } from '../application/ports/station-journal.js'
import { AdvisoryLockKey, advisoryTransactionLock } from '../db/advisory-locks.js'
import type { Database, Tx } from '../db/client.js'
import { asteroid, players, stations } from '../db/schema.js'
import { isOnMap } from '../infra/map-asteroids.js'
import { recordPlayerConnection, type PlayerConnection } from '../infra/player-connections.js'
import { isActiveStation } from '../infra/station-activity.js'
import { mapRules, spawnDistances, type MapRules } from '../map/config.js'
import type { AppServices } from '../types/api.js'
import { requestAsteroidBeltTopUp } from './asteroid-belt.service.js'

/**
 * Where a station may stand, for a new station (`createStationForPlayer`) and for a hidden one
 * whose player comes back (`returnHiddenStation`), so both follow the same rules.
 */

/**
 * The part of the world where a station may be placed: away from its borders.
 *
 * @param rules Map settings from `mapRules`.
 * @returns The bounds of the area.
 */
export function stationArea(rules: MapRules): WorldBounds {
  return stationSpawnBounds(rules.worldBounds, rules.stationSpawnRules.minBorderDistance)
}

/**
 * Reads what is on the map at an instant and gives the distances a station placed then must keep
 * (`stationSpawnRules`): from the hubs, the active stations and the asteroids of the map
 * (`isOnMap`). A hidden station keeps no place, so a returning station's own row does not count either.
 *
 * @param db Database client or transaction.
 * @param rules Map settings from `mapRules`.
 * @param at Instant of the placement, which decides the active stations.
 * @returns The required rules and the rules a fallback may drop.
 */
export async function readStationPlacementRules(
  db: Database | Tx,
  rules: MapRules,
  at: Date,
): Promise<{ requiredRules: DistanceRule[]; rules: DistanceRule[] }> {
  const stationPoints = await db
    .select({ x: stations.x, y: stations.y })
    .from(stations)
    .innerJoin(players, eq(players.id, stations.playerId))
    .where(isActiveStation(at, rules))
  const asteroidPoints = await db
    .select({ x: asteroid.x, y: asteroid.y })
    .from(asteroid)
    .where(isOnMap(db))
  return stationSpawnRules(spawnDistances(rules), {
    hubs: rules.hubPoints,
    stations: stationPoints,
    asteroids: asteroidPoints,
  })
}

/** What `returnHiddenStation` needs. */
export type ReturnStationServices = Pick<
  AppServices,
  'db' | 'catalog' | 'logger' | 'stationTransactions' | 'stationJournal' | 'stationWakeSchedule'
>

/**
 * Puts the hidden station of a player who connects again back on the map. A station is hidden
 * after a month without a connection (`isActiveStation`), and its place may be taken since. It
 * goes to the valid position closest to its old one, which is the old one itself when that is still
 * valid. A station that moves gets a journal entry, and while the station scan guarantee of
 * `map.json` is on, the return asks for a belt top-up, since a hidden station is not covered by it.
 * The station's wake event, which stopped while it was hidden, is scheduled again, due at once.
 *
 * The player's connection is recorded in the same transaction (`recordPlayerConnection`), which is
 * what makes the station active: the move and the return commit together, or neither does and the
 * next request tries again. The transaction takes the station lock first, then the
 * `asteroidBeltTopUp` advisory lock, whose other holders take no station lock. Under both it
 * checks again that the station is hidden, so of two requests at once the second changes nothing.
 *
 * Rigs and freighters store the times of their trips, so a trip that is somehow still under way
 * after a month ends when it would have.
 *
 * @param services Application services.
 * @param connection The connection of the player, as the authentication step records it.
 * @returns `true` when the station was hidden: it is back and the connection is recorded. `false`
 *   when there was nothing to do, and the connection is still to be recorded.
 */
export async function returnHiddenStation(
  services: ReturnStationServices,
  connection: PlayerConnection,
): Promise<boolean> {
  const { playerId, at } = connection
  const rules = mapRules(services.catalog)
  const hidden = await findHiddenStation(services.db, playerId, at, rules)
  if (hidden === null) {
    return false
  }

  const returned = await services.stationTransactions.run(async (tx) => {
    if (!(await services.stationTransactions.lockStation(tx, hidden.id))) {
      return null
    }
    await tx.execute(advisoryTransactionLock(AdvisoryLockKey.asteroidBeltTopUp))
    const station = await findHiddenStation(tx, playerId, at, rules)
    if (station === null) {
      return null
    }

    const from: Point = { x: station.x, y: station.y }
    const { point: to, usedFallback } = findNearestPointWithFallback({
      origin: from,
      bounds: stationArea(rules),
      ...(await readStationPlacementRules(tx, rules, at)),
    })
    if (to.x !== from.x || to.y !== from.y) {
      await tx
        .update(stations)
        .set({ x: to.x, y: to.y, updatedAt: at })
        .where(eq(stations.id, station.id))
      await services.stationJournal.append(tx, { id: station.id, playerId }, [
        stationRelocatedJournalRecord(from, to, at),
      ])
    }
    if (rules.asteroidSpawnRules.stationScanGuarantee !== null) {
      await requestAsteroidBeltTopUp(tx, {
        trigger: 'station_returned',
        stationId: station.id,
        at,
      })
    }
    // The wake event stopped while the station was hidden. Due now, it settles the absence even when
    // the player's requests do not.
    await services.stationWakeSchedule.schedule(tx, station.id, at.getTime())
    await recordPlayerConnection(tx, connection)
    return { stationId: station.id, from, to, usedFallback }
  })

  if (returned === null) {
    return false
  }
  if (returned.usedFallback) {
    services.logger.warn(returned, 'station_return_fallback')
  } else {
    services.logger.info(returned, 'station_returned')
  }
  return true
}

/** Reads the player's station when it is hidden at an instant, and `null` otherwise. */
async function findHiddenStation(
  db: Database | Tx,
  playerId: string,
  at: Date,
  rules: MapRules,
): Promise<{ id: string; x: number; y: number } | null> {
  const [row] = await db
    .select({ id: stations.id, x: stations.x, y: stations.y })
    .from(stations)
    .innerJoin(players, eq(players.id, stations.playerId))
    .where(and(eq(stations.playerId, playerId), not(isActiveStation(at, rules))))
  return row ?? null
}

/** The journal entry of a station that came back to a new position. */
function stationRelocatedJournalRecord(from: Point, to: Point, at: Date): StationJournalRecord {
  const distance = Math.max(1, Math.round(distanceUnits(from, to)))
  return {
    eventType: 'station.relocated.v1',
    importance: 'warning',
    description: `The station moved ${String(distance)} units during your long absence: its old place was no longer available.`,
    occurredAt: at.getTime(),
    metadata: { from, to },
  }
}
