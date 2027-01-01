import { and, asc, count, desc, eq, gt, sql, type SQL } from 'drizzle-orm'
import { alias } from 'drizzle-orm/pg-core'
import type {
  NetWorthBoardReader,
  NetWorthBoardRequest,
  RankedNetWorthStanding,
  StoredNetWorthBoard,
} from '../application/ports/station-net-worths.js'
import type { Database } from '../db/client.js'
import { players, stationNetWorth, stations } from '../db/schema.js'
import type { MapRules } from '../map/config.js'
import { isActiveStation } from './station-activity.js'

/** The alias of `station_net_worth` in the count of the rows with a larger score. */
const LARGER = 'larger_score'
const larger = alias(stationNetWorth, LARGER)

/** The rank of the row of `station_net_worth` that the query reads (ADR-0012). */
export const scoreRank =
  sql<number>`1 + (select count(*) from ${stationNetWorth} as ${sql.identifier(
    LARGER,
  )} where ${gt(larger.score, stationNetWorth.score)})`.mapWith(Number)

/**
 * Up to four statements in one `REPEATABLE READ` transaction. The count of the larger scores
 * reads a range of `station_net_worth_score_idx` for a row near the top, and scans the narrow table
 * for a row far down.
 */
export class DrizzleNetWorthBoard implements NetWorthBoardReader {
  constructor(
    private readonly db: Database,
    private readonly rules: Pick<MapRules, 'hideStationAfterMs'>,
  ) {}

  read({
    playerId,
    focusStationId,
    topSize,
    at,
  }: NetWorthBoardRequest): Promise<StoredNetWorthBoard> {
    const isActive = isActiveStation(at, this.rules)
    const standingColumns = {
      playerId: stationNetWorth.playerId,
      stationId: sql<string | null>`case when ${isActive} then ${stations.id} end`,
      displayName: players.displayName,
      totalCredits: stationNetWorth.netWorth,
      credits: stationNetWorth.credits,
      inventoryCredits: stationNetWorth.inventoryCredits,
      freighterCargoCredits: stationNetWorth.freighterCargoCredits,
      buildingsCredits: stationNetWorth.buildingsCredits,
      score: stationNetWorth.score,
      marsReputation: stationNetWorth.marsReputation,
      moonReputation: stationNetWorth.moonReputation,
      beltReputation: stationNetWorth.beltReputation,
      reputationScore: stationNetWorth.reputationScore,
    }
    return this.db.transaction(
      async (tx) => {
        const top = await tx
          .select(standingColumns)
          .from(stationNetWorth)
          .innerJoin(players, eq(players.id, stationNetWorth.playerId))
          .innerJoin(stations, eq(stations.id, stationNetWorth.stationId))
          .orderBy(desc(stationNetWorth.score), asc(stationNetWorth.playerId))
          .limit(topSize)

        const readRanked = async (
          condition: SQL | undefined,
        ): Promise<RankedNetWorthStanding | null> => {
          const [row] = await tx
            .select({ ...standingColumns, rank: scoreRank })
            .from(stationNetWorth)
            .innerJoin(players, eq(players.id, stationNetWorth.playerId))
            .innerJoin(stations, eq(stations.id, stationNetWorth.stationId))
            .where(condition)
          return row ?? null
        }
        const own = await readRanked(eq(stationNetWorth.playerId, playerId))
        const focus =
          focusStationId === null
            ? null
            : await readRanked(and(eq(stationNetWorth.stationId, focusStationId), isActive))

        const [rows] = await tx.select({ total: count() }).from(stationNetWorth)

        return { playerCount: rows?.total ?? 0, top, own, focus }
      },
      { isolationLevel: 'repeatable read', accessMode: 'read only' },
    )
  }
}
