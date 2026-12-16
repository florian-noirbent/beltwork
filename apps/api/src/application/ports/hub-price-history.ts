import type { HubTradeKind } from './hub-repository.js'

/**
 * Port of the reads of the hub history (`hub_trades`) that the price history and the market
 * statistics need (roadmap item `P6-08`). It only reads and takes no lock: what it returns is an
 * estimate that stays true until the next trade at the hub, like every hub read (ADR-0009, section
 * 3). The Drizzle adapter is `DrizzleHubRepository` (`infra/hub.repository.ts`), which also
 * implements `HubRepository`; the two ports are apart so that the writers of the hub state do not
 * depend on these reads.
 *
 * Every price here is a stored one, never computed again: the spot price stored with a row of the
 * history, or, before the first row, the base price the commodity was seeded at. A commodity is
 * seeded at `target_stock`, where the spot price is the base price exactly, and that base price is
 * the `previous_base_price` of the first `retune` row, or the stored `base_price` when the
 * commodity has never been retuned.
 */

/** A row of the hub history as the price history shows it. */
export interface HubPriceStep {
  readonly kind: HubTradeKind
  /**
   * Time of the row: the effective time of the commit or of the bootstrap run that wrote it, never
   * before the time of the commodity's row before it (`HubRepository.appendTrades`), so time order
   * is commit order.
   */
  readonly occurredAt: Date
  /** The spot price before a `retune`, under the old parameters; `null` for a trade. */
  readonly spotPriceBefore: number | null
  /** The spot price after the row. */
  readonly spotPriceAfter: number
}

/**
 * The history of one commodity over a time range from `from` to `to`. A row belongs to the instant
 * of its `occurred_at` and the price at an instant is the one after every row of that instant, so
 * the rows at `from` count in the opening price and the range holds the rows after `from`, up to
 * and including `to`.
 */
export interface HubPriceSteps {
  /** The spot price in force at `from`: that of the last row at or before it, or the seed. */
  readonly openingSpotPrice: number
  /** The rows after `from` and up to `to`, in time order and, at one instant, in commit order. */
  readonly steps: readonly HubPriceStep[]
}

/**
 * What happened to one stored commodity in a time window from `from` to `to`, counted the way
 * `HubPriceSteps` counts a range.
 */
export interface HubMarketWindow {
  readonly hubId: string
  readonly resourceId: string
  /** The spot price in force at `from`: that of the last row at or before it, or the seed. */
  readonly openingSpotPrice: number
  /** The units of the sale and purchase rows after `from` and up to `to`, both sides together. */
  readonly tradedUnits: number
}

/** Reads the hub history. */
export interface HubPriceHistory<TTx> {
  /**
   * Reads the history of one commodity from `from` to `to` (`HubPriceSteps`).
   *
   * @param tx Transaction of the caller.
   * @param hubId Hub of the commodity.
   * @param resourceId Resource of the commodity.
   * @param from Start of the range.
   * @param to End of the range.
   * @returns The opening price and the rows of the range, or `null` when the commodity is not
   *   stored.
   */
  readPriceSteps(
    tx: TTx,
    hubId: string,
    resourceId: string,
    from: Date,
    to: Date,
  ): Promise<HubPriceSteps | null>

  /**
   * Reads, for every stored commodity of every hub, the opening price and the traded units of the
   * window from `from` to `to` (`HubMarketWindow`), in one statement.
   *
   * @param tx Transaction of the caller.
   * @param from Start of the window.
   * @param to End of the window.
   * @returns One entry per stored commodity, in no particular order.
   */
  readMarketWindows(tx: TTx, from: Date, to: Date): Promise<HubMarketWindow[]>
}
