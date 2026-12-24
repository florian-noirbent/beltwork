import {
  spotPrice,
  type HubCommodityParameters,
  type HubState,
  type TradeSide,
  type TripQuote,
} from '../../src/index.js'
import type { HarnessRules } from './rules.js'

/**
 * The hub stocks of the economy harness. A stock moves only with trades, as in the game, unless the
 * run has a {@link HubStockDrift}. The report counts the units a drift added and removed, so its
 * goods still balance.
 */

/**
 * A return of every hub stock towards its `target_stock` over time, which the game does not have.
 * Only a run option, for question Q1 of `gameconfig/README.md`.
 */
export interface HubStockDrift {
  /** In which the distance of a stock to its target halves. */
  readonly halfLifeMs: number
}

interface HubTradeRecord {
  readonly at: number
  readonly botId: string
  readonly hubId: string
  readonly tripId: string
  readonly resourceId: string
  readonly side: TradeSide
  readonly quantity: number
  readonly totalCredits: number
  readonly commissionCredits: number
  readonly stockBefore: number
  readonly stockAfter: number
  readonly spotBefore: number
  readonly spotAfter: number
}

/** Where the stock stood at its last trade, and when. */
interface StockAnchor {
  stock: number
  at: number
}

function commodityKey(hubId: string, resourceId: string): string {
  return `${hubId}/${resourceId}`
}

export class HubMarkets {
  private readonly anchors = new Map<string, StockAnchor>()
  private readonly driftUnits = new Map<string, number>()
  private readonly log: HubTradeRecord[] = []

  /** As the world bootstrap does. */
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

  get drifts(): boolean {
    return this.drift !== null
  }

  /** The stock of its last trade, moved by the drift when the run has one. */
  stock(hubId: string, resourceId: string, at: number): number {
    const anchor = this.anchor(hubId, resourceId)
    if (this.drift === null || at <= anchor.at) {
      return anchor.stock
    }
    const { targetStock } = this.parameters(hubId, resourceId)
    const kept = 2 ** (-(at - anchor.at) / this.drift.halfLifeMs)
    return Math.round(targetStock + (anchor.stock - targetStock) * kept)
  }

  seed(hubId: string, resourceId: string): number {
    return this.parameters(hubId, resourceId).targetStock
  }

  /** As `quoteTrip` reads it. */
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

  spot(hubId: string, resourceId: string, at: number): number {
    return spotPrice(this.parameters(hubId, resourceId), this.stock(hubId, resourceId, at))
  }

  /** Writes the stocks of a committed trip and logs its lines. */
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

  /** In commit order. */
  trades(): readonly HubTradeRecord[] {
    return this.log
  }

  /** Net, so negative when the drift removed more. */
  driftedUnits(hubId: string, resourceId: string, at: number): number {
    const key = commodityKey(hubId, resourceId)
    const pending = this.stock(hubId, resourceId, at) - this.anchor(hubId, resourceId).stock
    return (this.driftUnits.get(key) ?? 0) + pending
  }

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
