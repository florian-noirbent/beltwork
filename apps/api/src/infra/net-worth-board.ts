import { asc, count, desc, eq, gt, sql } from 'drizzle-orm'
import { alias } from 'drizzle-orm/pg-core'
import type {
  NetWorthBoardReader,
  StoredNetWorthBoard,
} from '../application/ports/station-net-worths.js'
import type { Database } from '../db/client.js'
import { players, stationNetWorth } from '../db/schema.js'

/** The alias of `station_net_worth` in the count of the rows with a larger net worth. */
const LARGER = 'larger_net_worth'

const standingColumns = {
  playerId: stationNetWorth.playerId,
  displayName: players.displayName,
  totalCredits: stationNetWorth.netWorth,
  credits: stationNetWorth.credits,
  inventoryCredits: stationNetWorth.inventoryCredits,
  freighterCargoCredits: stationNetWorth.freighterCargoCredits,
  buildingsCredits: stationNetWorth.buildingsCredits,
}

/**
 * Three statements in one `REPEATABLE READ` transaction. The count of the larger net worths reads a
 * range of `station_net_worth_board_idx` for a row near the top, and scans the narrow table for a
 * row far down.
 */
export class DrizzleNetWorthBoard implements NetWorthBoardReader {
  constructor(private readonly db: Database) {}

  read(playerId: string, topSize: number): Promise<StoredNetWorthBoard> {
    return this.db.transaction(
      async (tx) => {
        const top = await tx
          .select(standingColumns)
          .from(stationNetWorth)
          .innerJoin(players, eq(players.id, stationNetWorth.playerId))
          .orderBy(desc(stationNetWorth.netWorth), asc(stationNetWorth.playerId))
          .limit(topSize)

        const larger = alias(stationNetWorth, LARGER)
        const [own] = await tx
          .select({
            ...standingColumns,
            rank: sql<number>`1 + (select count(*) from ${stationNetWorth} as ${sql.identifier(
              LARGER,
            )} where ${gt(larger.netWorth, stationNetWorth.netWorth)})`.mapWith(Number),
          })
          .from(stationNetWorth)
          .innerJoin(players, eq(players.id, stationNetWorth.playerId))
          .where(eq(stationNetWorth.playerId, playerId))

        const [rows] = await tx.select({ total: count() }).from(stationNetWorth)

        return { playerCount: rows?.total ?? 0, top, own: own ?? null }
      },
      { isolationLevel: 'repeatable read', accessMode: 'read only' },
    )
  }
}
