import { and, eq } from 'drizzle-orm'
import type { Database } from '../db/client.js'
import { players, stationNetWorth, stations } from '../db/schema.js'
import type { MapRules } from '../map/config.js'
import { netWorthRank } from './net-worth-board.js'
import { isActiveStation } from './station-activity.js'

export interface StationOwnerRow {
  playerId: string
  displayName: string
  /** `null` for a player older than the portraits who has not picked one. */
  portrait: number | null
  lastSeenAt: Date | null
  /** `null`, like `rank`, while the station is not on the leaderboard. */
  netWorth: number | null
  rank: number
}

/** The owner of a station that the map shows at `at`, or `null` for a hidden or unknown station. */
export async function readStationOwner(
  db: Database,
  stationId: string,
  at: Date,
  rules: Pick<MapRules, 'hideStationAfterMs'>,
): Promise<StationOwnerRow | null> {
  const [row] = await db
    .select({
      playerId: players.id,
      displayName: players.displayName,
      portrait: players.portrait,
      lastSeenAt: players.lastSeenAt,
      netWorth: stationNetWorth.netWorth,
      rank: netWorthRank,
    })
    .from(stations)
    .innerJoin(players, eq(players.id, stations.playerId))
    .leftJoin(stationNetWorth, eq(stationNetWorth.stationId, stations.id))
    .where(and(eq(stations.id, stationId), isActiveStation(at, rules)))
  return row ?? null
}
