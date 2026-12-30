import type { TradeTrip } from '@beltwork/domain'
import { and, asc, desc, eq, inArray, ne } from 'drizzle-orm'
import type { TradeTripQueries, TradingStation } from '../application/ports/trade-trips.js'
import type { Tx } from '../db/client.js'
import { stationBuildings, stations, tradeTripLines, tradeTrips } from '../db/schema.js'
import { stationPlaceColumns, storedStationPositionAt } from './station-position.js'
import {
  STORED_TRIP_COLUMNS,
  STORED_TRIP_LINE_COLUMNS,
  tradeTripFromRows,
  type StoredTradeTrip,
  type StoredTradeTripLine,
} from './trade-trip-rows.js'

/**
 * The active trips use the partial index `trade_trips_station_active_idx`, the completed ones
 * `trade_trips_station_launched_idx`.
 */
export class DrizzleTradeTripQueries implements TradeTripQueries<Tx> {
  async findTradingStation(
    tx: Tx,
    playerId: string,
    tradeDockType: string,
    at: number,
  ): Promise<TradingStation | null> {
    const [row] = await tx
      .select({
        stationId: stations.id,
        ...stationPlaceColumns,
        vipUntil: stations.vipUntil,
        tradeDockLevel: stationBuildings.level,
      })
      .from(stations)
      .leftJoin(
        stationBuildings,
        and(
          eq(stationBuildings.stationId, stations.id),
          eq(stationBuildings.buildingType, tradeDockType),
        ),
      )
      .where(eq(stations.playerId, playerId))
      .limit(1)
    if (!row) {
      return null
    }
    return {
      stationId: row.stationId,
      position: storedStationPositionAt(row, at),
      tradeDockLevel: row.tradeDockLevel ?? 0,
      vipUntil: row.vipUntil?.getTime() ?? null,
    }
  }

  async listTrips(tx: Tx, stationId: string, recentCompleted: number): Promise<TradeTrip[]> {
    const ofStation = eq(tradeTrips.stationId, stationId)
    const active = await tx
      .select(STORED_TRIP_COLUMNS)
      .from(tradeTrips)
      .where(and(ofStation, ne(tradeTrips.phase, 'completed')))
    const completed =
      recentCompleted > 0
        ? await tx
            .select(STORED_TRIP_COLUMNS)
            .from(tradeTrips)
            .where(and(ofStation, eq(tradeTrips.phase, 'completed')))
            .orderBy(desc(tradeTrips.launchedAt), desc(tradeTrips.id))
            .limit(recentCompleted)
        : []
    const rows = [...active, ...completed].sort(newestLaunchFirst)
    if (rows.length === 0) {
      return []
    }

    const lineRows = await tx
      .select({ tripId: tradeTripLines.tripId, ...STORED_TRIP_LINE_COLUMNS })
      .from(tradeTripLines)
      .where(
        inArray(
          tradeTripLines.tripId,
          rows.map((row) => row.id),
        ),
      )
      .orderBy(asc(tradeTripLines.tripId), asc(tradeTripLines.resourceId))
    const linesByTrip = new Map<string, StoredTradeTripLine[]>()
    for (const { tripId, ...line } of lineRows) {
      linesByTrip.set(tripId, [...(linesByTrip.get(tripId) ?? []), line])
    }
    return rows.map((row) => tradeTripFromRows(row, linesByTrip.get(row.id) ?? []))
  }
}

/** Then by id, descending, as `trade_trips_station_launched_idx` orders them. */
function newestLaunchFirst(left: StoredTradeTrip, right: StoredTradeTrip): number {
  const byLaunch = right.launchedAt.getTime() - left.launchedAt.getTime()
  if (byLaunch !== 0) {
    return byLaunch
  }
  return left.id < right.id ? 1 : left.id > right.id ? -1 : 0
}
