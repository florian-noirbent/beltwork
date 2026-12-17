import { and, eq, gt, inArray, ne, sql } from 'drizzle-orm'
import { alias } from 'drizzle-orm/pg-core'
import type {
  LockedNetWorthBatch,
  StationNetWorthRecount,
  StoredStationHoldings,
} from '../application/ports/station-net-worths.js'
import type { Database, Tx } from '../db/client.js'
import { keyShareStationBatch, lockStationNetWorthRows } from '../db/row-locks.js'
import {
  accounts,
  stationBuildings,
  stationInventory,
  stationNetWorth,
  stations,
  tradeTripLines,
  tradeTrips,
} from '../db/schema.js'

type Holdings = StoredStationHoldings['holdings']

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
 * `StationNetWorthRecount` over Drizzle.
 *
 * `lockNextBatch` runs three statements: it takes the next stations in ascending id with a key
 * share lock (`keyShareStationBatch`), inserts their missing rows of `station_net_worth` (`ON
 * CONFLICT DO NOTHING`), and locks the rows of the batch in ascending station id
 * (`lockStationNetWorthRows`).
 *
 * `readHoldings` runs four statements, whatever the number of stations:
 *
 * - `stations` joined to the player's `wallet` and `transit` rows of `accounts`;
 * - the rows of `station_inventory` with units;
 * - the `purchase` lines of `trade_trip_lines` whose trip is not `completed`: goods bought at a hub
 *   that are on a freighter;
 * - the rows of `station_buildings`.
 *
 * It holds the client whose transactions `run` opens, and no state of its own.
 */
export class DrizzleStationNetWorthRecount implements StationNetWorthRecount<Tx> {
  /**
   * @param db Client whose transactions `run` opens.
   */
  constructor(private readonly db: Database) {}

  run<T>(work: (tx: Tx) => Promise<T>): Promise<T> {
    return this.db.transaction(work, { isolationLevel: 'read committed' })
  }

  async lockNextBatch(
    tx: Tx,
    afterStationId: string | null,
    limit: number,
  ): Promise<LockedNetWorthBatch> {
    const batch = await keyShareStationBatch(tx, afterStationId, limit)
    if (batch.length === 0) {
      return { stationIds: [], lastStationId: null }
    }

    await tx
      .insert(stationNetWorth)
      .values(
        batch.map((station) => ({
          stationId: station.stationId,
          playerId: station.playerId,
          netWorth: 0,
          credits: 0,
          inventoryCredits: 0,
          freighterCargoCredits: 0,
          buildingsCredits: 0,
          updatedAt: station.lastSimulatedAt,
        })),
      )
      .onConflictDoNothing()

    const locked = await lockStationNetWorthRows(
      tx,
      batch.map((station) => station.stationId),
    )

    return {
      stationIds: locked,
      // A station deleted while the select waited for it is skipped, so a short batch does not
      // mean the end: only an empty one does.
      lastStationId: batch.at(-1)?.stationId ?? null,
    }
  }

  async readHoldings(tx: Tx, stationIds: readonly string[]): Promise<StoredStationHoldings[]> {
    if (stationIds.length === 0) {
      return []
    }
    const ids = [...stationIds]
    const wallets = alias(accounts, 'wallet_accounts')
    const transits = alias(accounts, 'transit_accounts')
    const owners = await tx
      .select({
        stationId: stations.id,
        playerId: stations.playerId,
        lastSimulatedAt: stations.lastSimulatedAt,
        walletCredits: sql<number>`coalesce(${wallets.balance}, 0)`.mapWith(Number),
        transitCredits: sql<number>`coalesce(${transits.balance}, 0)`.mapWith(Number),
      })
      .from(stations)
      .leftJoin(wallets, and(eq(wallets.playerId, stations.playerId), eq(wallets.kind, 'wallet')))
      .leftJoin(
        transits,
        and(eq(transits.playerId, stations.playerId), eq(transits.kind, 'transit')),
      )
      .where(inArray(stations.id, ids))

    const inventory = new Map<string, Record<string, number>>()
    const inventoryRows = await tx
      .select({
        stationId: stationInventory.stationId,
        resourceId: stationInventory.resourceKey,
        units: stationInventory.amount,
      })
      .from(stationInventory)
      .where(and(inArray(stationInventory.stationId, ids), gt(stationInventory.amount, 0)))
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
      .where(
        and(
          inArray(tradeTrips.stationId, ids),
          ne(tradeTrips.phase, 'completed'),
          eq(tradeTripLines.side, 'purchase'),
        ),
      )
    for (const row of cargoRows) {
      addUnits(cargo, row.stationId, row.resourceId, row.units)
    }

    const buildings = new Map<string, Holdings['buildings'][number][]>()
    const buildingRows = await tx
      .select({
        stationId: stationBuildings.stationId,
        buildingType: stationBuildings.buildingType,
        level: stationBuildings.level,
        status: stationBuildings.status,
      })
      .from(stationBuildings)
      .where(inArray(stationBuildings.stationId, ids))
    for (const { stationId, ...building } of buildingRows) {
      const list = buildings.get(stationId) ?? []
      list.push(building)
      buildings.set(stationId, list)
    }

    return owners.map(
      ({ stationId, playerId, lastSimulatedAt, walletCredits, transitCredits }) => ({
        stationId,
        playerId,
        lastSimulatedAt: lastSimulatedAt.getTime(),
        holdings: {
          walletCredits,
          transitCredits,
          inventory: inventory.get(stationId) ?? {},
          freighterCargo: cargo.get(stationId) ?? {},
          buildings: buildings.get(stationId) ?? [],
        },
      }),
    )
  }
}
