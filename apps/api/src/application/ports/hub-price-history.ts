import type { HubTradeKind } from './hub-repository.js'

/**
 * Reads of the hub history for the price history and the market statistics, without a lock. Every
 * price is a stored one. Before the first row, it is the base price the commodity was seeded at.
 */

export interface HubPriceStep {
  readonly kind: HubTradeKind
  /** Never before the time of the commodity's previous row, so time order is commit order. */
  readonly occurredAt: Date
  /** Under the old parameters. `null` for a trade. */
  readonly spotPriceBefore: number | null
  readonly spotPriceAfter: number
}

/**
 * The rows at `from` count in the opening price, and the range holds the rows after `from`, up to
 * and including `to`.
 */
export interface HubPriceSteps {
  /** The price of the last row at or before `from`, or the seed. */
  readonly openingSpotPrice: number
  /** In commit order. */
  readonly steps: readonly HubPriceStep[]
}

export interface HubMarketWindow {
  readonly hubId: string
  readonly resourceId: string
  /** The price of the last row at or before `from`, or the seed. */
  readonly openingSpotPrice: number
  /** Sales and purchases together. */
  readonly tradedUnits: number
}

export interface HubPriceHistory<TTx> {
  readPriceSteps(
    tx: TTx,
    hubId: string,
    resourceId: string,
    from: Date,
    to: Date,
  ): Promise<HubPriceSteps | null>

  readMarketWindows(tx: TTx, from: Date, to: Date): Promise<HubMarketWindow[]>
}
