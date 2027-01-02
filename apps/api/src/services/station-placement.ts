import {
  distanceUnits,
  findNearestPointWithFallback,
  stationKeptPlaces,
  stationParkingSpot,
  stationPositionAt,
  stationSpawnBounds,
  stationSpawnRules,
  parkingArea,
  type DistanceRule,
  type ParkingArea,
  type ParkingDistances,
  type Point,
  type WorldBounds,
} from '@beltwork/domain'
import { and, eq, ne, not } from 'drizzle-orm'
import type { StationJournalRecord } from '../application/ports/station-journal.js'
import { AdvisoryLockKey, advisoryTransactionLock } from '../db/advisory-locks.js'
import type { Database, Tx } from '../db/client.js'
import { asteroid, players, stations } from '../db/schema.js'
import { asteroidCourseColumns, asteroidPositionAt } from '../infra/asteroid-position.js'
import { isOnMap } from '../infra/map-asteroids.js'
import { recordPlayerConnection, type PlayerConnection } from '../infra/player-connections.js'
import { isActiveStation } from '../infra/station-activity.js'
import {
  driftingStationFromRow,
  stationPlaceColumns,
  stationPlaceToColumns,
  storedStationPositionAt,
  type StationPlaceRow,
} from '../infra/station-position.js'
import { mapRules, spawnDistances, type MapRules } from '../map/config.js'
import type { AppServices } from '../types/api.js'
import { settleStation } from '../application/settle-station.js'
import { settleStationDeps } from './station-settlement.js'
import { requestAsteroidBeltTopUp } from './asteroid-belt.service.js'

/**
 * Where a station may stand, for a new station (`createStationForPlayer`) and for a hidden one
 * whose player comes back (`returnHiddenStation`), so both follow the same rules.
 */

/**
 * The part of the world where a station may be placed: away from its borders.
 */
export function stationArea(rules: MapRules): WorldBounds {
  return stationSpawnBounds(rules.worldBounds, rules.stationSpawnRules.minBorderDistance)
}

/** What a station keeps away from where it parks. The asteroids drift, so they do not count. */
export function parkingDistances(rules: MapRules): ParkingDistances {
  return {
    minBorderDistance: rules.stationSpawnRules.minBorderDistance,
    minHubDistance: rules.spawnConstraints.minHubDistance,
    minStationDistance: rules.stationSpawnRules.avoidOverlapRadius,
  }
}

/** Where a station may park at an instant, between the places that the other active stations keep. */
export async function readParkingArea(
  tx: Tx,
  rules: MapRules,
  stationId: string,
  at: Date,
): Promise<ParkingArea> {
  const others = await tx
    .select(stationPlaceColumns)
    .from(stations)
    .innerJoin(players, eq(players.id, stations.playerId))
    .where(and(ne(stations.id, stationId), isActiveStation(at, rules)))
  return parkingArea(parkingDistances(rules), {
    worldBounds: rules.worldBounds,
    hubs: rules.hubPoints,
    otherSpots: others.flatMap((row) => stationKeptPlaces(driftingStationFromRow(row))),
  })
}

/**
 * Reads what is on the map at an instant and gives the distances a station placed then must keep
 * (`stationSpawnRules`): from the hubs, the active stations and the asteroids of the map
 * (`isOnMap`). A station on a course counts where it is and where it will park. A hidden station
 * keeps no place, so a returning station's own row does not count either.
 */
export async function readStationPlacementRules(
  db: Database | Tx,
  rules: MapRules,
  at: Date,
): Promise<{ requiredRules: DistanceRule[]; rules: DistanceRule[] }> {
  const stationRows = await db
    .select(stationPlaceColumns)
    .from(stations)
    .innerJoin(players, eq(players.id, stations.playerId))
    .where(isActiveStation(at, rules))
  const asteroidRows = await db.select(asteroidCourseColumns).from(asteroid).where(isOnMap(db))
  return stationSpawnRules(spawnDistances(rules), {
    hubs: rules.hubPoints,
    stations: stationRows.flatMap((row) => {
      const station = driftingStationFromRow(row)
      const spot = stationParkingSpot(station)
      return station.course === null ? [spot] : [stationPositionAt(station, at.getTime()), spot]
    }),
    asteroids: asteroidRows.map((row) => asteroidPositionAt(row, at.getTime(), rules.worldBounds)),
  })
}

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
 * next request tries again. The transaction takes the station lock first, and settles
 * a station with a course. Then it takes the `asteroidBeltTopUp` advisory lock. The course command
 * takes both in the same order, and the belt top-up takes no station lock. Under both locks it
 * checks again that the station is hidden, so of two requests at once the second changes nothing.
 *
 * Rigs and freighters store the times of their trips, so a trip that is somehow still under way
 * after a month ends when it would have.
 */
export async function returnHiddenStation(
  services: AppServices,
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
    if (hidden.courseToX !== null) {
      // The course went on during the absence, as long as there was water for it.
      await settleStation(settleStationDeps(services), tx, {
        stationId: hidden.id,
        effectiveAt: at.getTime(),
        trigger: 'read',
      })
    }
    await tx.execute(advisoryTransactionLock(AdvisoryLockKey.asteroidBeltTopUp))
    const station = await findHiddenStation(tx, playerId, at, rules)
    if (station === null) {
      return null
    }

    const from = storedStationPositionAt(station, at.getTime())
    const { point: to, usedFallback } = findNearestPointWithFallback({
      origin: { x: Math.round(from.x), y: Math.round(from.y) },
      bounds: stationArea(rules),
      ...(await readStationPlacementRules(tx, rules, at)),
    })
    // It parks there: a course that it still had ends with its absence.
    if (to.x !== station.x || to.y !== station.y || station.courseToX !== null) {
      await tx
        .update(stations)
        .set({ ...stationPlaceToColumns({ position: to, course: null }), updatedAt: at })
        .where(eq(stations.id, station.id))
    }
    // A distance below 1 is only the rounding to whole coordinates.
    if (distanceUnits(from, to) >= 1) {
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
): Promise<({ id: string } & StationPlaceRow) | null> {
  const [row] = await db
    .select({ id: stations.id, ...stationPlaceColumns })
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
    metadata: { from, to, distance },
  }
}
