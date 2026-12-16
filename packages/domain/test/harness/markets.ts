import {
  spotPrice,
  type HubCommodityParameters,
  type HubState,
  type TradeSide,
  type TripQuote,
} from '../../src/index.js'
import type { HarnessRules } from './rules.js'

/**
 * The hub stocks of the economy harness (roadmap item `P7-06`). Under the rules of the game a stock
 * moves only with trades (D21): it starts at `target_stock`, the commit of a trip writes the stocks
 * of `quoteTrip`, and nothing happens between two trades.
 *
 * The harness can also run with a drift that the game does not have, to measure owner question Q1
 * of `gameconfig/README.md` before the owner decides it: with {@link HubStockDrift}, the stock of
 * every commodity returns towards its `target_stock` between trades, halving its distance to it
 * every half-life. The drift is applied only here, never in `src`, and a run with it reports the
 * units it added and removed, so its goods still balance.
 */

/**
 * A return of every hub stock towards its `target_stock` over time, which the game does not have
 * (D21). Only a run option of the harness, for owner question Q1.
 */
export interface HubStockDrift {
  /** Time in which the distance of a stock to its target halves, in milliseconds, above zero. */
  readonly halfLifeMs: number
}

/** One line of a committed trip to a hub, as the trade log keeps it. */
export interface HubTradeRecord {
  readonly at: number
  readonly botId: string
  readonly hubId: string
  readonly tripId: string
  readonly resourceId: string
  readonly side: TradeSide
  readonly quantity: number
  /** Proceeds of a sale or cost of a purchase, before commission. */
  readonly totalCredits: number
  readonly commissionCredits: number
  readonly stockBefore: number
  readonly stockAfter: number
  readonly spotBefore: number
  readonly spotAfter: number
}

/** The stock of one commodity: where it stood at its last trade, and when. */
interface StockAnchor {
  stock: number
  at: number
}

/** The key of a commodity of a hub in the maps of this module. */
export function commodityKey(hubId: string, resourceId: string): string {
  return `${hubId}/${resourceId}`
}

/** The stocks of every hub, the trade log and the units the drift moved. */
export class HubMarkets {
  private readonly anchors = new Map<string, StockAnchor>()
  private readonly driftUnits = new Map<string, number>()
  private readonly log: HubTradeRecord[] = []

  /**
   * Seeds every commodity at its `target_stock`, as the world bootstrap does.
   *
   * @param rules The harness rules.
   * @param drift The drift of the run, or `null` for the rule of the game.
   * @param startAt The instant the stocks are seeded at.
   */
  constructor(
    private readonly rules: HarnessRules,
    private readonly drift: HubStockDrift | null,
    startAt: number,
  ) {
    if (drift !== null && !(Number.isFinite(drift.halfLifeMs) && drift.halfLifeMs > 0)) {
      throw new Error(`the drift half-life must be above zero, got ${String(drift.halfLifeMs)}`)
    }
    for (const hub of rules.hubs) {
      for (const [resourceId, parameters] of hub.commodities) {
        this.anchors.set(commodityKey(hub.id, resourceId), {
          stock: parameters.targetStock,
          at: startAt,
        })
      }
    }
  }

  /** Whether the run moves stocks between trades. */
  get drifts(): boolean {
    return this.drift !== null
  }

  /**
   * The stock of a commodity at an instant: the stock of its last trade, moved by the drift when
   * the run has one.
   *
   * @throws Error when the hub does not list the commodity.
   */
  stock(hubId: string, resourceId: string, at: number): number {
    const anchor = this.anchor(hubId, resourceId)
    if (this.drift === null || at <= anchor.at) {
      return anchor.stock
    }
    const { targetStock } = this.parameters(hubId, resourceId)
    const kept = 2 ** (-(at - anchor.at) / this.drift.halfLifeMs)
    return Math.round(targetStock + (anchor.stock - targetStock) * kept)
  }

  /** The seed of a commodity: its `target_stock`. */
  seed(hubId: string, resourceId: string): number {
    return this.parameters(hubId, resourceId).targetStock
  }

  /**
   * A hub as `quoteTrip` reads it at an instant.
   *
   * @throws Error when the rules have no such hub.
   */
  hubState(hubId: string, at: number): HubState {
    const hub = this.rules.hubs.find((candidate) => candidate.id === hubId)
    if (hub === undefined) {
      throw new Error(`the config has no hub ${hubId}`)
    }
    return new Map(
      [...hub.commodities].map(([resourceId, parameters]) => [
        resourceId,
        { parameters, stock: this.stock(hubId, resourceId, at) },
      ]),
    )
  }

  /** The spot price of a commodity at an instant. */
  spot(hubId: string, resourceId: string, at: number): number {
    return spotPrice(this.parameters(hubId, resourceId), this.stock(hubId, resourceId, at))
  }

  /**
   * Writes the stocks of a committed trip, as the commit does under the hub lock, and logs its
   * lines.
   *
   * @param hubId The hub.
   * @param at The commit instant.
   * @param botId The bot that traded.
   * @param tripId The trip.
   * @param quote The quote the trip was committed with, priced on the stocks at `at`.
   * @throws Error when a line's stock before is not the stock at `at`: the quote is stale.
   */
  commit(hubId: string, at: number, botId: string, tripId: string, quote: TripQuote): void {
    for (const line of quote.lines) {
      const key = commodityKey(hubId, line.resourceId)
      const anchor = this.anchor(hubId, line.resourceId)
      const before = this.stock(hubId, line.resourceId, at)
      if (before !== line.stockBefore) {
        throw new Error(`stale quote for ${key}: stock ${before}, quoted ${line.stockBefore}`)
      }
      this.driftUnits.set(key, (this.driftUnits.get(key) ?? 0) + before - anchor.stock)
      const parameters = this.parameters(hubId, line.resourceId)
      this.log.push({
        at,
        botId,
        hubId,
        tripId,
        resourceId: line.resourceId,
        side: line.side,
        quantity: line.quantity,
        totalCredits: line.totalCredits,
        commissionCredits: line.commissionCredits,
        stockBefore: line.stockBefore,
        stockAfter: line.stockAfter,
        spotBefore: spotPrice(parameters, line.stockBefore),
        spotAfter: line.spotPriceAfter,
      })
      this.anchors.set(key, { stock: line.stockAfter, at })
    }
  }

  /** Every line traded, in commit order. */
  trades(): readonly HubTradeRecord[] {
    return this.log
  }

  /**
   * The units the drift added to a commodity up to an instant, net (negative when it removed
   * more). Always zero without drift.
   */
  driftedUnits(hubId: string, resourceId: string, at: number): number {
    const key = commodityKey(hubId, resourceId)
    const pending = this.stock(hubId, resourceId, at) - this.anchor(hubId, resourceId).stock
    return (this.driftUnits.get(key) ?? 0) + pending
  }

  /** The pricing parameters of a commodity. */
  parameters(hubId: string, resourceId: string): HubCommodityParameters {
    const parameters = this.rules.hubs.find((hub) => hub.id === hubId)?.commodities.get(resourceId)
    if (parameters === undefined) {
      throw new Error(`hub ${hubId} does not list ${resourceId}`)
    }
    return parameters
  }

  private anchor(hubId: string, resourceId: string): StockAnchor {
    const anchor = this.anchors.get(commodityKey(hubId, resourceId))
    if (anchor === undefined) {
      throw new Error(`hub ${hubId} does not list ${resourceId}`)
    }
    return anchor
  }
}
