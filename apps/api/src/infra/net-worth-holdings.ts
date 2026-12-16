import { and, eq, gt, ne, sql } from 'drizzle-orm'
import { alias } from 'drizzle-orm/pg-core'
import type {
  NetWorthHoldingsReader,
  PlayerHoldings,
} from '../application/ports/net-worth-holdings.js'
import type { Database } from '../db/client.js'
import {
  accounts,
  players,
  stationBuildings,
  stationInventory,
  stations,
  tradeTripLines,
  tradeTrips,
} from '../db/schema.js'

/** Adds `units` of a resource to the quantities of a station, creating its record if needed. */
function addUnits(
  byStation: Map<string, Record<string, number>>,
  stationId: string,
  resourceId: string,
  units: number,
): void {
  const quantities = byStation.get(stationId) ?? {}
  quantities[resourceId] = (quantities[resourceId] ?? 0) + units
  byStation.set(stationId, quantities)
}

/**
 * `NetWorthHoldingsReader` over Drizzle. Four statements, whatever the number of players, in one
 * read-only `REPEATABLE READ` transaction, so they all see the same snapshot:
 *
 * - `players` joined to `stations` and to the player's `wallet` and `transit` rows of `accounts`;
 * - the rows of `station_inventory` with units;
 * - the `purchase` lines of `trade_trip_lines` whose trip is not `completed`: goods bought at a hub
 *   that are on a freighter (read with the partial index `trade_trips_station_active_idx`);
 * - every row of `station_buildings`.
 *
 * It holds the client whose transaction it opens, and no state of its own.
 */
export class DrizzleNetWorthHoldings implements NetWorthHoldingsReader {
  /**
   * @param db Client whose transaction `readAll` opens.
   */
  constructor(private readonly db: Database) {}

  readAll(): Promise<PlayerHoldings[]> {
    return this.db.transaction(
      async (tx) => {
        const wallets = alias(accounts, 'wallet_accounts')
        const transits = alias(accounts, 'transit_accounts')
        const owners = await tx
          .select({
            playerId: players.id,
            displayName: players.displayName,
            stationId: stations.id,
            walletCredits: sql<number>`coalesce(${wallets.balance}, 0)`.mapWith(Number),
            transitCredits: sql<number>`coalesce(${transits.balance}, 0)`.mapWith(Number),
          })
          .from(stations)
          .innerJoin(players, eq(players.id, stations.playerId))
          .leftJoin(wallets, and(eq(wallets.playerId, players.id), eq(wallets.kind, 'wallet')))
          .leftJoin(transits, and(eq(transits.playerId, players.id), eq(transits.kind, 'transit')))

        const inventory = new Map<string, Record<string, number>>()
        const inventoryRows = await tx
          .select({
            stationId: stationInventory.stationId,
            resourceId: stationInventory.resourceKey,
            units: stationInventory.amount,
          })
          .from(stationInventory)
          .where(gt(stationInventory.amount, 0))
        for (const row of inventoryRows) {
          addUnits(inventory, row.stationId, row.resourceId, row.units)
        }

        const cargo = new Map<string, Record<string, number>>()
        const cargoRows = await tx
          .select({
            stationId: tradeTrips.stationId,
            resourceId: tradeTripLines.resourceId,
            units: tradeTripLines.quantity,
          })
          .from(tradeTripLines)
          .innerJoin(tradeTrips, eq(tradeTrips.id, tradeTripLines.tripId))
          .where(and(ne(tradeTrips.phase, 'completed'), eq(tradeTripLines.side, 'purchase')))
        for (const row of cargoRows) {
          addUnits(cargo, row.stationId, row.resourceId, row.units)
        }

        const buildings = new Map<string, PlayerHoldings['buildings'][number][]>()
        const buildingRows = await tx
          .select({
            stationId: stationBuildings.stationId,
            buildingType: stationBuildings.buildingType,
            level: stationBuildings.level,
            status: stationBuildings.status,
          })
          .from(stationBuildings)
        for (const { stationId, ...building } of buildingRows) {
          const list = buildings.get(stationId) ?? []
          list.push(building)
          buildings.set(stationId, list)
        }

        return owners.map(({ stationId, ...owner }) => ({
          ...owner,
          inventory: inventory.get(stationId) ?? {},
          freighterCargo: cargo.get(stationId) ?? {},
          buildings: buildings.get(stationId) ?? [],
        }))
      },
      { isolationLevel: 'repeatable read', accessMode: 'read only' },
    )
  }
}
