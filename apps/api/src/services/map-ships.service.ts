import type { MapShip, MapShipsResponse } from '@beltwork/contracts'
import { miningOperationHomeAt, type MiningPhase } from '@beltwork/domain'
import { and, eq, gt, isNull, ne } from 'drizzle-orm'
import { miningOperations, players, stations, tradeTrips } from '../db/schema.js'
import { isActiveStation } from '../infra/station-activity.js'
import { mapRules } from '../map/config.js'
import type { AppServices } from '../types/api.js'

/**
 * The read model behind `GET /v1/map/ships`: one query for the rigs and one for the freighters,
 * whatever the number of ships. It settles no station, so it works from the stored times and not
 * from the stored phase, which is late until a station is next settled.
 *
 * It must never tell a bot from a player, nor say what a ship carries.
 */

type MapShipsServices = Pick<AppServices, 'db' | 'catalog'>

type MapShipsScope = {
  readonly playerId: string
  readonly at: number
}

function mapShip(
  stationId: string,
  destination: MapShip['destination'],
  trip: { launchedAt: number; homeAt: number; outboundMs: number; returnMs: number },
): MapShip {
  return {
    station_id: stationId,
    destination,
    launched_at: new Date(trip.launchedAt).toISOString(),
    home_at: new Date(trip.homeAt).toISOString(),
    outbound_ms: trip.outboundMs,
    return_ms: trip.returnMs,
  }
}

async function readRigs(
  { db, catalog }: MapShipsServices,
  { playerId, at }: MapShipsScope,
): Promise<MapShip[]> {
  const rows = await db
    .select({
      stationId: miningOperations.stationId,
      asteroidId: miningOperations.asteroidId,
      status: miningOperations.status,
      startedAt: miningOperations.startedAt,
      phaseFinishAt: miningOperations.phaseFinishAt,
      travelMs: miningOperations.travelMs,
      miningRateUnitsPerMin: miningOperations.miningRateUnitsPerMin,
      quantityTarget: miningOperations.quantityTarget,
    })
    .from(miningOperations)
    .innerJoin(stations, eq(stations.id, miningOperations.stationId))
    .innerJoin(players, eq(players.id, stations.playerId))
    .where(
      and(
        isNull(miningOperations.completedAt),
        ne(stations.playerId, playerId),
        isActiveStation(new Date(at), mapRules(catalog)),
      ),
    )
  return rows.flatMap((row) => {
    const homeAt = miningOperationHomeAt({
      phase: row.status as MiningPhase,
      phaseFinishAt: row.phaseFinishAt?.getTime() ?? null,
      quantityTarget: row.quantityTarget,
      miningRateUnitsPerMin: row.miningRateUnitsPerMin,
      travelMs: row.travelMs,
    })
    // Not `<=`: an unknown stored status gives no time, and must not fail the read for everyone.
    if (homeAt === null || !(homeAt > at)) {
      return []
    }
    return [
      mapShip(
        row.stationId,
        { kind: 'asteroid', asteroid_id: row.asteroidId },
        {
          launchedAt: row.startedAt.getTime(),
          homeAt,
          outboundMs: row.travelMs,
          returnMs: row.travelMs,
        },
      ),
    ]
  })
}

function freighterDestination(trip: {
  hubId: string | null
  meetX: number | null
  meetY: number | null
}): MapShip['destination'] | null {
  if (trip.hubId !== null) {
    return { kind: 'hub', hub_id: trip.hubId }
  }
  return trip.meetX === null || trip.meetY === null
    ? null
    : { kind: 'meeting_point', x: trip.meetX, y: trip.meetY }
}

async function readFreighters(
  { db, catalog }: MapShipsServices,
  { playerId, at }: MapShipsScope,
): Promise<MapShip[]> {
  const rows = await db
    .select({
      stationId: tradeTrips.stationId,
      hubId: tradeTrips.hubId,
      meetX: tradeTrips.meetX,
      meetY: tradeTrips.meetY,
      launchedAt: tradeTrips.launchedAt,
      arriveAt: tradeTrips.arriveAt,
      returnAt: tradeTrips.returnAt,
    })
    .from(tradeTrips)
    .innerJoin(stations, eq(stations.id, tradeTrips.stationId))
    .innerJoin(players, eq(players.id, stations.playerId))
    .where(
      and(
        // Lets PostgreSQL use the partial index of the trips that are not over.
        ne(tradeTrips.phase, 'completed'),
        gt(tradeTrips.returnAt, new Date(at)),
        ne(stations.playerId, playerId),
        isActiveStation(new Date(at), mapRules(catalog)),
      ),
    )
  return rows.flatMap((row) => {
    const destination = freighterDestination(row)
    if (destination === null) {
      return []
    }
    const arriveAt = row.arriveAt.getTime()
    const launchedAt = row.launchedAt.getTime()
    const homeAt = row.returnAt.getTime()
    return [
      mapShip(row.stationId, destination, {
        launchedAt,
        homeAt,
        outboundMs: arriveAt - launchedAt,
        returnMs: homeAt - arriveAt,
      }),
    ]
  })
}

/** Takes no lock and writes nothing. */
export async function listShipsOfOtherPlayers(
  services: MapShipsServices,
  scope: MapShipsScope,
): Promise<MapShipsResponse> {
  const [rigs, freighters] = await Promise.all([
    readRigs(services, scope),
    readFreighters(services, scope),
  ])
  return { ships: [...rigs, ...freighters] }
}
