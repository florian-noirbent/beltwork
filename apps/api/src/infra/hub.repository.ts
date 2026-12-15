import { and, asc, eq } from 'drizzle-orm'
import type {
  HubRepository,
  HubTradeRecord,
  StoredHubCommodity,
  StoredHubParameters,
} from '../application/ports/hub-repository.js'
import type { Tx } from '../db/client.js'
import { withHubLock } from '../db/row-locks.js'
import { accounts, hubCommodities, hubs, hubTrades } from '../db/schema.js'

/**
 * `HubRepository` over Drizzle: the tables `hubs`, `hub_commodities` and `hub_trades`, and the hub's
 * row of `accounts`. It is stateless, so one instance serves every transaction.
 */
export class DrizzleHubRepository implements HubRepository<Tx> {
  async ensureHub(tx: Tx, hubId: string): Promise<boolean> {
    const created = await tx
      .insert(hubs)
      .values({ id: hubId })
      .onConflictDoNothing()
      .returning({ id: hubs.id })
    // `accounts_hub_kind_unique_idx` keeps one hub account per hub.
    await tx.insert(accounts).values({ kind: 'hub', hubId }).onConflictDoNothing()
    return created.length > 0
  }

  lockHub(tx: Tx, hubId: string): Promise<boolean> {
    return withHubLock(tx, hubId)
  }

  async listCommodities(tx: Tx, hubId: string | null): Promise<StoredHubCommodity[]> {
    const rows = await tx
      .select({
        hubId: hubCommodities.hubId,
        resourceId: hubCommodities.resourceId,
        stock: hubCommodities.stock,
        targetStock: hubCommodities.targetStock,
        maxStock: hubCommodities.maxStock,
        basePrice: hubCommodities.basePrice,
        elasticity: hubCommodities.elasticity,
        spread: hubCommodities.spread,
        hubBuys: hubCommodities.hubBuys,
      })
      .from(hubCommodities)
      .where(hubId === null ? undefined : eq(hubCommodities.hubId, hubId))
      .orderBy(asc(hubCommodities.hubId), asc(hubCommodities.resourceId))

    return rows.map(({ hubId: rowHubId, resourceId, stock, ...parameters }) => ({
      hubId: rowHubId,
      resourceId,
      stock,
      parameters,
    }))
  }

  async insertCommodity(tx: Tx, commodity: StoredHubCommodity): Promise<void> {
    await tx.insert(hubCommodities).values({
      hubId: commodity.hubId,
      resourceId: commodity.resourceId,
      stock: commodity.stock,
      ...parameterColumns(commodity.parameters),
    })
  }

  async updateParameters(
    tx: Tx,
    hubId: string,
    resourceId: string,
    parameters: StoredHubParameters,
  ): Promise<void> {
    await tx
      .update(hubCommodities)
      .set(parameterColumns(parameters))
      .where(commodityKey(hubId, resourceId))
  }

  async updateStock(tx: Tx, hubId: string, resourceId: string, stock: number): Promise<void> {
    await tx.update(hubCommodities).set({ stock }).where(commodityKey(hubId, resourceId))
  }

  async appendTrades(tx: Tx, records: readonly HubTradeRecord[]): Promise<void> {
    // One statement per row keeps the identity order equal to the order given.
    for (const { previousParameters: previous, ...row } of records) {
      await tx.insert(hubTrades).values({
        ...row,
        previousTargetStock: previous?.targetStock ?? null,
        previousMaxStock: previous?.maxStock ?? null,
        previousBasePrice: previous?.basePrice ?? null,
        previousElasticity: previous?.elasticity ?? null,
        previousSpread: previous?.spread ?? null,
        previousHubBuys: previous?.hubBuys ?? null,
      })
    }
  }
}

function parameterColumns(parameters: StoredHubParameters) {
  return {
    targetStock: parameters.targetStock,
    maxStock: parameters.maxStock,
    basePrice: parameters.basePrice,
    elasticity: parameters.elasticity,
    spread: parameters.spread,
    hubBuys: parameters.hubBuys,
  }
}

function commodityKey(hubId: string, resourceId: string) {
  return and(eq(hubCommodities.hubId, hubId), eq(hubCommodities.resourceId, resourceId))
}
