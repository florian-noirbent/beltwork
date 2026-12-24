import { sql } from 'drizzle-orm'
import type {
  StationNetWorthRow,
  StationNetWorths,
} from '../application/ports/station-net-worths.js'
import type { Tx } from '../db/client.js'
import { stationNetWorth } from '../db/schema.js'

/**
 * `StationNetWorths` over Drizzle: one `INSERT ... ON CONFLICT (station_id) DO UPDATE` of
 * `station_net_worth` for all the rows, which leaves a row whose values did not change. It is stateless, so one instance serves every request.
 */
export class DrizzleStationNetWorths implements StationNetWorths<Tx> {
  async save(tx: Tx, rows: readonly StationNetWorthRow[]): Promise<void> {
    if (rows.length === 0) {
      return
    }
    await tx
      .insert(stationNetWorth)
      .values(
        rows.map(({ stationId, playerId, netWorth, updatedAt }) => ({
          stationId,
          playerId,
          netWorth: netWorth.totalCredits,
          credits: netWorth.credits,
          inventoryCredits: netWorth.inventoryCredits,
          freighterCargoCredits: netWorth.freighterCargoCredits,
          buildingsCredits: netWorth.buildingsCredits,
          updatedAt: new Date(updatedAt),
        })),
      )
      .onConflictDoUpdate({
        target: stationNetWorth.stationId,
        set: {
          netWorth: sql`excluded.net_worth`,
          credits: sql`excluded.credits`,
          inventoryCredits: sql`excluded.inventory_credits`,
          freighterCargoCredits: sql`excluded.freighter_cargo_credits`,
          buildingsCredits: sql`excluded.buildings_credits`,
          updatedAt: sql`excluded.updated_at`,
        },
        // The total is the sum of the parts, so it changes only with one of them.
        setWhere: sql`(${stationNetWorth.credits}, ${stationNetWorth.inventoryCredits},
          ${stationNetWorth.freighterCargoCredits}, ${stationNetWorth.buildingsCredits})
          is distinct from (excluded.credits, excluded.inventory_credits,
          excluded.freighter_cargo_credits, excluded.buildings_credits)`,
      })
  }
}
