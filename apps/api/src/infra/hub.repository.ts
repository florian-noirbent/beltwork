import { and, asc, eq, gt, lte, sql, type SQL } from 'drizzle-orm'
import type {
  HubMarketWindow,
  HubPriceHistory,
  HubPriceSteps,
} from '../application/ports/hub-price-history.js'
import type {
  HubRepository,
  HubTradeRecord,
  StoredHubCommodity,
  StoredHubParameters,
} from '../application/ports/hub-repository.js'
import type { Tx } from '../db/client.js'
import { withHubLock } from '../db/row-locks.js'
import { accounts, hubCommodities, hubs, hubTrades } from '../db/schema.js'
import { notifyLiveUpdate } from './live-update-channel.js'

/**
 * `HubRepository` and `HubPriceHistory` over Drizzle: the tables `hubs`, `hub_commodities` and
 * `hub_trades`, and the hub's row of `accounts`. It is stateless, so one instance serves every
 * transaction. The history reads find the rows of a commodity with the index
 * `hub_trades_hub_resource_occurred_idx` (`hub_id`, `resource_id`, `occurred_at`, `id`) and its first
 * `retune` with the partial index `hub_trades_hub_resource_retune_idx`. Every write that moves a
 * price (a new commodity, new parameters, a new stock) sends a `hub_prices` notification of the hub
 * (`notifyLiveUpdate`, ADR-0014), which PostgreSQL delivers once per hub when the caller's
 * transaction commits.
 */
export class DrizzleHubRepository implements HubRepository<Tx>, HubPriceHistory<Tx> {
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
    await notifyLiveUpdate(tx, { kind: 'hub_prices', hubId: commodity.hubId })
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
    await notifyLiveUpdate(tx, { kind: 'hub_prices', hubId })
  }

  async updateStock(tx: Tx, hubId: string, resourceId: string, stock: number): Promise<void> {
    await tx.update(hubCommodities).set({ stock }).where(commodityKey(hubId, resourceId))
    await notifyLiveUpdate(tx, { kind: 'hub_prices', hubId })
  }

  async appendTrades(tx: Tx, records: readonly HubTradeRecord[]): Promise<void> {
    // One statement per row keeps the identity order equal to the order given.
    for (const { previousParameters: previous, ...row } of records) {
      await tx.insert(hubTrades).values({
        ...row,
        occurredAt: notBeforeLastRowSql(row.hubId, row.resourceId, row.occurredAt),
        previousTargetStock: previous?.targetStock ?? null,
        previousMaxStock: previous?.maxStock ?? null,
        previousBasePrice: previous?.basePrice ?? null,
        previousElasticity: previous?.elasticity ?? null,
        previousSpread: previous?.spread ?? null,
        previousHubBuys: previous?.hubBuys ?? null,
      })
    }
  }

  async readPriceSteps(
    tx: Tx,
    hubId: string,
    resourceId: string,
    from: Date,
    to: Date,
  ): Promise<HubPriceSteps | null> {
    const [commodity] = await tx
      .select({ openingSpotPrice: openingSpotPriceSql(from) })
      .from(hubCommodities)
      .where(commodityKey(hubId, resourceId))
    if (!commodity) {
      return null
    }

    const steps = await tx
      .select({
        kind: hubTrades.kind,
        occurredAt: hubTrades.occurredAt,
        spotPriceBefore: hubTrades.spotPriceBefore,
        spotPriceAfter: hubTrades.spotPriceAfter,
      })
      .from(hubTrades)
      .where(
        and(
          eq(hubTrades.hubId, hubId),
          eq(hubTrades.resourceId, resourceId),
          gt(hubTrades.occurredAt, from),
          lte(hubTrades.occurredAt, to),
        ),
      )
      .orderBy(asc(hubTrades.occurredAt), asc(hubTrades.id))
    return { openingSpotPrice: commodity.openingSpotPrice, steps }
  }

  async readMarketWindows(tx: Tx, from: Date, to: Date): Promise<HubMarketWindow[]> {
    return tx
      .select({
        hubId: hubCommodities.hubId,
        resourceId: hubCommodities.resourceId,
        openingSpotPrice: openingSpotPriceSql(from),
        tradedUnits: sql<number>`(
          select coalesce(sum(${hubTrades.quantity}), 0)
          from ${hubTrades}
          where ${sameCommodity()}
            and ${hubTrades.kind} <> 'retune'
            and ${gt(hubTrades.occurredAt, from)}
            and ${lte(hubTrades.occurredAt, to)}
        )`.mapWith(Number),
      })
      .from(hubCommodities)
  }
}

/**
 * The time to store on a new row of the history: `occurredAt`, or the time of the commodity's last
 * row when that is later. A commit reads the clock before it waits for the hub lock, so the commit
 * that writes second may hold the earlier clock time. Without this, the history in time order
 * would end at a price that is not the last one committed.
 */
function notBeforeLastRowSql(hubId: string, resourceId: string, occurredAt: Date): SQL<Date> {
  return sql<Date>`greatest(
    ${sql.param(occurredAt, hubTrades.occurredAt)}::timestamptz,
    (
      select last_row.occurred_at
      from ${hubTrades} as last_row
      where last_row.hub_id = ${hubId} and last_row.resource_id = ${resourceId}
      order by last_row.occurred_at desc
      limit 1
    )
  )`
}

/** Ties a subquery on `hub_trades` to the `hub_commodities` row of the outer query. */
function sameCommodity(): SQL {
  return sql`${hubTrades.hubId} = ${hubCommodities.hubId} and ${hubTrades.resourceId} = ${hubCommodities.resourceId}`
}

/**
 * The spot price in force at the instant `at`, for the `hub_commodities` row of the outer query:
 * the price stored with the last row of the history at or before that instant, else the price of
 * the seed. The seed is at `target_stock`, where the spot price is the base price exactly: the base
 * price that the first `retune` replaced, or the stored one when there is no `retune`
 * (`HubPriceHistory`).
 */
function openingSpotPriceSql(at: Date): SQL.Aliased<number> {
  return sql<number>`coalesce(
    (
      select ${hubTrades.spotPriceAfter}
      from ${hubTrades}
      where ${sameCommodity()} and ${lte(hubTrades.occurredAt, at)}
      order by ${hubTrades.occurredAt} desc, ${hubTrades.id} desc
      limit 1
    ),
    (
      select ${hubTrades.previousBasePrice}::double precision
      from ${hubTrades}
      where ${sameCommodity()} and ${hubTrades.kind} = 'retune'
      order by ${hubTrades.occurredAt}, ${hubTrades.id}
      limit 1
    ),
    ${hubCommodities.basePrice}::double precision
  )`
    .mapWith(Number)
    .as('opening_spot_price')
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
