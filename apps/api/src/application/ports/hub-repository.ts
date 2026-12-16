import type { HubCommodityParameters, TradeSide } from '@beltwork/domain'

/**
 * Port of the hub state (ADR-0009, sections 1, 4 and 8): the hubs, the stock and the parameters
 * last applied of each hub commodity, and the history of what moved a stock. The Drizzle adapter is
 * `infra/hub.repository.ts`.
 *
 * Every method runs inside a transaction that the caller opened (`Transactions`). `TTx` is the
 * adapter's transaction handle, which application code passes along without looking inside. A
 * method that writes a hub's rows is called only while the transaction holds that hub's lock
 * (`lockHub`); `ensureHub` is the one exception, because it creates the row that is locked.
 */

/**
 * The parameters of a hub commodity as stored: those of the domain, with `hubBuys` always given.
 * They are the parameters last applied from the config.
 */
export type StoredHubParameters = Required<HubCommodityParameters>

/** One commodity of one hub, as stored. */
export interface StoredHubCommodity {
  readonly hubId: string
  readonly resourceId: string
  /** Whole units, at least zero. It may lie above `parameters.maxStock` after a retune. */
  readonly stock: number
  readonly parameters: StoredHubParameters
}

/**
 * Kind of a row of the hub history: a player's sale or purchase (seen from the player, as
 * `TradeSide`), or a `retune`, a change of parameters.
 */
export type HubTradeKind = TradeSide | 'retune'

/** One row of the hub history (`hub_trades`). It names no player and no station. */
export interface HubTradeRecord {
  readonly hubId: string
  readonly resourceId: string
  readonly kind: HubTradeKind
  /** Units traded, at least 1; zero for a `retune`. */
  readonly quantity: number
  /** Proceeds of a sale or cost of a purchase before commission, whole credits; zero for a `retune`. */
  readonly totalCredits: number
  /** The stock after the row; for a `retune`, the unchanged stock. */
  readonly stockAfter: number
  /** The spot price before a `retune`, under the old parameters; `null` for a trade. */
  readonly spotPriceBefore: number | null
  /** The spot price at `stockAfter`, under the parameters in force after the row. */
  readonly spotPriceAfter: number
  /**
   * The parameters a `retune` replaced, those in force until the row; `null` for a trade. With the
   * parameters stored on the commodity, they give the parameters of every period of the history.
   */
  readonly previousParameters: StoredHubParameters | null
  /**
   * Effective time of the commit or of the bootstrap run that wrote the row. `appendTrades` stores
   * the time of the commodity's last row instead when that one is later.
   */
  readonly occurredAt: Date
}

/** Reads and writes the hub state. */
export interface HubRepository<TTx> {
  /**
   * Creates the hub's row and its `hub` ledger account when they are missing, and changes nothing
   * that exists. When two transactions create the same hub at once, the second waits for the first
   * and then finds the rows.
   *
   * @param tx Transaction of the caller.
   * @param hubId Config id of the hub.
   * @returns `true` when this call created the hub row, `false` when it existed.
   */
  ensureHub(tx: TTx, hubId: string): Promise<boolean>

  /**
   * Takes the hub lock (`withHubLock`, step 5 of the lock order of ADR-0003) and holds it until the
   * transaction ends.
   *
   * @param tx Transaction of the caller.
   * @param hubId Hub to lock.
   * @returns `true` when the hub exists and is now locked.
   */
  lockHub(tx: TTx, hubId: string): Promise<boolean>

  /**
   * Reads the commodities of one hub, or of every hub, ordered by hub and resource. It takes no
   * lock: under the hub lock it reads the stocks that the previous holder committed, and without it
   * it reads an estimate.
   *
   * @param tx Transaction of the caller.
   * @param hubId Hub to read, or `null` for every hub.
   * @returns The stored commodities.
   */
  listCommodities(tx: TTx, hubId: string | null): Promise<StoredHubCommodity[]>

  /**
   * Inserts a commodity of a hub. Call it under the hub lock.
   *
   * @param tx Transaction holding the hub lock.
   * @param commodity The commodity, its stock and its parameters.
   */
  insertCommodity(tx: TTx, commodity: StoredHubCommodity): Promise<void>

  /**
   * Stores new parameters of a commodity and leaves its stock as it is. Call it under the hub lock.
   *
   * @param tx Transaction holding the hub lock.
   * @param hubId Hub of the commodity.
   * @param resourceId Resource of the commodity.
   * @param parameters The parameters to store.
   */
  updateParameters(
    tx: TTx,
    hubId: string,
    resourceId: string,
    parameters: StoredHubParameters,
  ): Promise<void>

  /**
   * Stores a new stock of a commodity. Call it under the hub lock, from a trade commit.
   *
   * @param tx Transaction holding the hub lock.
   * @param hubId Hub of the commodity.
   * @param resourceId Resource of the commodity.
   * @param stock Whole units, at least zero.
   */
  updateStock(tx: TTx, hubId: string, resourceId: string, stock: number): Promise<void>

  /**
   * Appends rows to the hub history, in the order given. Call it under the hub lock. The times of
   * a commodity's rows never go back: a row whose `occurredAt` is before the time of the
   * commodity's last row is stored at that time. A writer reads the clock before it waits for the
   * hub lock, so its clock time may be the earlier one, and the price history reads the rows in
   * time order (`HubPriceHistory`).
   *
   * @param tx Transaction holding the hub lock.
   * @param records The rows.
   */
  appendTrades(tx: TTx, records: readonly HubTradeRecord[]): Promise<void>
}
