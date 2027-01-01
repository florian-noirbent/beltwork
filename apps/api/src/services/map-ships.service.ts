import type { MapShip, MapShipsResponse } from '@beltwork/contracts'
import { miningOperationHomeAt, type MiningPhase } from '@beltwork/domain'
import { and, eq, gte, inArray, isNull, ne, or, sql, type SQL } from 'drizzle-orm'
import type { PgTable } from 'drizzle-orm/pg-core'
import { helpRequests, miningOperations, players, stations, tradeTrips } from '../db/schema.js'
import { toStationPlace } from '../application/station-place.js'
import {
  isOpenHelpRequestOfStation,
  openHelpRequestColumns,
  toOpenHelpRequest,
} from '../infra/open-help-request.js'
import { isActiveStation } from '../infra/station-activity.js'
import { driftingStationFromRow, stationPlaceColumns } from '../infra/station-position.js'
import { mapRules } from '../map/config.js'
import type { AppServices } from '../types/api.js'

/**
 * The read model behind `GET /v1/map/ships`: one query for the cursor, one each for the rigs, the
 * freighters and the stations, whatever their number. It settles no station, so it works from the stored times and not
 * from the stored phase, which is late until a station is next settled.
 *
 * It must never tell a bot from a player, nor say what a ship carries.
 */

type MapShipsServices = Pick<AppServices, 'db' | 'catalog'>

type MapShipsScope = {
  readonly playerId: string
  readonly at: number
}

/** What an earlier read has seen. Its text form is the `cursor` of the contract. */
type ShipsCursor = {
  /** Every transaction with a lower number had ended, so the read saw all its writes. */
  readonly openTransaction: bigint
  readonly at: number
}

/**
 * After this long without a read, a client gets every ship again: a tab that was hidden, or a
 * laptop that slept.
 */
const CURSOR_LIFETIME_MS = 5 * 60_000

/**
 * How far back a completed rig is looked for. `completed_at` is when the rig was home, not when the
 * settle wrote it, so the window is as long as a worker may be behind.
 */
const COMPLETED_WINDOW_MS = 6 * 3_600_000

function parseCursor(text: string): ShipsCursor {
  const [openTransaction = '', at = ''] = text.split('-')
  return { openTransaction: BigInt(openTransaction), at: Number(at) }
}

async function readCursor({ db }: MapShipsServices, at: number): Promise<ShipsCursor> {
  const { rows } = await db.execute<{ open_transaction: string }>(
    sql`select pg_snapshot_xmin(pg_current_snapshot())::text as open_transaction`,
  )
  return { openTransaction: BigInt(rows[0]?.open_transaction ?? 0), at }
}

/** A cursor ahead of the database comes from another one, such as before a restore. */
function isUsable(since: ShipsCursor, now: ShipsCursor): boolean {
  return (
    since.openTransaction <= now.openTransaction &&
    since.at <= now.at &&
    now.at - since.at <= CURSOR_LIFETIME_MS
  )
}

/**
 * The rows written by a transaction that the read of `since` may not have seen. It compares the
 * number of the transaction that wrote the row (`xmin`), not `updated_at`: a wake event settles its
 * station at the time it was due, however late it runs, so a new row may hold an old time. `age`
 * compares the 32-bit numbers of the rows correctly when they wrap around.
 */
function isWrittenSince(table: PgTable, since: ShipsCursor): SQL {
  return sql`age(${table}.xmin) <= age(${since.openTransaction.toString()}::text::xid8::xid)`
}

function mapShip(
  id: string,
  stationId: string,
  destination: MapShip['destination'],
  trip: { launchedAt: number; homeAt: number; outboundMs: number; returnMs: number },
): MapShip {
  return {
    id,
    station_id: stationId,
    destination,
    launched_at: new Date(trip.launchedAt).toISOString(),
    home_at: new Date(trip.homeAt).toISOString(),
    outbound_ms: trip.outboundMs,
    return_ms: trip.returnMs,
  }
}

/**
 * The rigs that are away and those that came home before the time the client knows: recalled, or
 * turned back at their asteroid. The client drops the others by itself.
 */
function changedRigs(since: ShipsCursor, at: number) {
  return and(
    isWrittenSince(miningOperations, since),
    or(
      isNull(miningOperations.completedAt),
      and(
        gte(miningOperations.completedAt, new Date(at - COMPLETED_WINDOW_MS)),
        or(
          isNull(miningOperations.returnReason),
          inArray(miningOperations.returnReason, ['destination_occupied', 'destination_depleted']),
        ),
      ),
    ),
  )
}

async function readRigs(
  { db, catalog }: MapShipsServices,
  { playerId, at }: MapShipsScope,
  since: ShipsCursor | null,
): Promise<MapShip[]> {
  const rows = await db
    .select({
      id: miningOperations.id,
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
        since === null ? isNull(miningOperations.completedAt) : changedRigs(since, at),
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
    // An unknown stored status gives no time, and must not fail the read for everyone.
    if (homeAt === null || !Number.isFinite(homeAt)) {
      return []
    }
    return [
      mapShip(
        row.id,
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
  since: ShipsCursor | null,
): Promise<MapShip[]> {
  const rows = await db
    .select({
      id: tradeTrips.id,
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
        since === null ? undefined : isWrittenSince(tradeTrips, since),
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
      mapShip(row.id, row.stationId, destination, {
        launchedAt,
        homeAt,
        outboundMs: arriveAt - launchedAt,
        returnMs: homeAt - arriveAt,
      }),
    ]
  })
}

/** A settle writes the row of its station, so this also holds stations that stayed where they were. */
async function readStations(
  { db, catalog }: MapShipsServices,
  { playerId, at }: MapShipsScope,
  since: ShipsCursor | null,
): Promise<MapShipsResponse['stations']> {
  const rows = await db
    .select({ id: stations.id, ...stationPlaceColumns, helpRequest: openHelpRequestColumns })
    .from(stations)
    .innerJoin(players, eq(players.id, stations.playerId))
    .leftJoin(helpRequests, isOpenHelpRequestOfStation(at))
    .where(
      and(
        since === null ? undefined : isWrittenSince(stations, since),
        ne(stations.playerId, playerId),
        isActiveStation(new Date(at), mapRules(catalog)),
      ),
    )
  return rows.map((row) => ({
    id: row.id,
    ...toStationPlace(driftingStationFromRow(row)),
    help_request: row.helpRequest && toOpenHelpRequest(row.helpRequest),
  }))
}

/** Takes no lock and writes nothing. */
export async function listShipsOfOtherPlayers(
  services: MapShipsServices,
  scope: MapShipsScope & { readonly since: string | null },
): Promise<MapShipsResponse> {
  // Before the rest, so that a change between the two reads is sent twice and never missed.
  const cursor = await readCursor(services, scope.at)
  const requested = scope.since === null ? null : parseCursor(scope.since)
  const since = requested !== null && isUsable(requested, cursor) ? requested : null

  const [rigs, freighters, stationPlaces] = await Promise.all([
    readRigs(services, scope, since),
    readFreighters(services, scope, since),
    readStations(services, scope, since),
  ])
  const ships = [...rigs, ...freighters]
  return {
    is_full: since === null,
    cursor: `${cursor.openTransaction}-${cursor.at}`,
    ships: since === null ? ships.filter((ship) => Date.parse(ship.home_at) > scope.at) : ships,
    stations: stationPlaces,
  }
}
