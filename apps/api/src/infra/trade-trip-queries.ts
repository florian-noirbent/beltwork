import type { TradeTrip } from '@beltwork/domain'
import { and, asc, desc, eq, inArray, ne } from 'drizzle-orm'
import type { TradeTripQueries, TradingStation } from '../application/ports/trade-trips.js'
import type { Tx } from '../db/client.js'
import { stationBuildings, stations, tradeTripLines, tradeTrips } from '../db/schema.js'
import {
  tradeTripFromRows,
  type StoredTradeTrip,
  type StoredTradeTripLine,
} from './trade-trip-rows.js'

/** The columns of a `trade_trips` row that a trip is built from. */
const tripColumns = {
  id: tradeTrips.id,
  hubId: tradeTrips.hubId,
  phase: tradeTrips.phase,
  launchedAt: tradeTrips.launchedAt,
  arriveAt: tradeTrips.arriveAt,
  returnAt: tradeTrips.returnAt,
}

/**
 * `TradeTripQueries` over Drizzle: `stations` with the Trade Dock's row of `station_buildings`, and
 * `trade_trips` with `trade_trip_lines`. The active trips are read with the partial index
 * `trade_trips_station_active_idx`, the recent completed ones with `trade_trips_station_launched_idx`.
 * It is stateless, so one instance serves every request.
 */
export class DrizzleTradeTripQueries implements TradeTripQueries<Tx> {
  async findTradingStation(
    tx: Tx,
    playerId: string,
    tradeDockType: string,
  ): Promise<TradingStation | null> {
    const [row] = await tx
      .select({
        stationId: stations.id,
        x: stations.x,
        y: stations.y,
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
      position: { x: row.x, y: row.y },
      tradeDockLevel: row.tradeDockLevel ?? 0,
    }
  }

  async listTrips(tx: Tx, stationId: string, recentCompleted: number): Promise<TradeTrip[]> {
    const active = await tx
      .select(tripColumns)
      .from(tradeTrips)
      .where(and(eq(tradeTrips.stationId, stationId), ne(tradeTrips.phase, 'completed')))
    const completed =
      recentCompleted > 0
        ? await tx
            .select(tripColumns)
            .from(tradeTrips)
            .where(and(eq(tradeTrips.stationId, stationId), eq(tradeTrips.phase, 'completed')))
            .orderBy(desc(tradeTrips.launchedAt), desc(tradeTrips.id))
            .limit(recentCompleted)
        : []
    const rows = [...active, ...completed].sort(newestLaunchFirst)
    if (rows.length === 0) {
      return []
    }

    const lineRows = await tx
      .select({
        tripId: tradeTripLines.tripId,
        resourceId: tradeTripLines.resourceId,
        side: tradeTripLines.side,
        quantity: tradeTripLines.quantity,
        totalCredits: tradeTripLines.totalCredits,
        commissionCredits: tradeTripLines.commissionCredits,
      })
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

/** Newest launch first, then by id, descending, as the index of the completed trips orders them. */
function newestLaunchFirst(left: StoredTradeTrip, right: StoredTradeTrip): number {
  const byLaunch = right.launchedAt.getTime() - left.launchedAt.getTime()
  if (byLaunch !== 0) {
    return byLaunch
  }
  return left.id < right.id ? 1 : left.id > right.id ? -1 : 0
}
