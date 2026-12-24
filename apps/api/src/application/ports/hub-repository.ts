import type { HubCommodityParameters, TradeSide } from '@beltwork/domain'

/**
 * The hub state (ADR-0009). Every method runs in the caller's transaction. A method that writes a
 * hub's rows is called only under that hub's lock, except `ensureHub`, which creates the row that
 * is locked.
 */

/** The parameters last applied from the config. */
export type StoredHubParameters = Required<HubCommodityParameters>

export interface StoredHubCommodity {
  readonly hubId: string
  readonly resourceId: string
  readonly stock: number
  readonly parameters: StoredHubParameters
}

/** A `retune` is a change of parameters. */
export type HubTradeKind = TradeSide | 'retune'

/** It names no player and no station. */
export interface HubTradeRecord {
  readonly hubId: string
  readonly resourceId: string
  readonly kind: HubTradeKind
  /** Zero for a `retune`. */
  readonly quantity: number
  readonly totalCredits: number
  readonly stockAfter: number
  /** Under the old parameters. `null` for a trade. */
  readonly spotPriceBefore: number | null
  /** Under the parameters in force after the row. */
  readonly spotPriceAfter: number
  /** `null` for a trade. */
  readonly previousParameters: StoredHubParameters | null
  /** `appendTrades` stores the time of the commodity's last row instead when that one is later. */
  readonly occurredAt: Date
}

export interface HubRepository<TTx> {
  /**
   * Changes nothing that exists. When two transactions create the same hub, the second waits and
   * then finds the rows.
   */
  ensureHub(tx: TTx, hubId: string): Promise<boolean>

  /** Step 5 of the lock order of ADR-0003, held until the transaction ends. */
  lockHub(tx: TTx, hubId: string): Promise<boolean>

  /** Ordered by hub and resource. Without the hub lock, the stocks are an estimate. */
  listCommodities(tx: TTx, hubId: string | null): Promise<StoredHubCommodity[]>

  insertCommodity(tx: TTx, commodity: StoredHubCommodity): Promise<void>

  updateParameters(
    tx: TTx,
    hubId: string,
    resourceId: string,
    parameters: StoredHubParameters,
  ): Promise<void>

  updateStock(tx: TTx, hubId: string, resourceId: string, stock: number): Promise<void>

  /**
   * In the order given. A writer reads the clock before it waits for the lock, so a row that is
   * earlier than the commodity's last one is stored at that one's time.
   */
  appendTrades(tx: TTx, records: readonly HubTradeRecord[]): Promise<void>
}
