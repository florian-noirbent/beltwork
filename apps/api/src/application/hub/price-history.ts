import {
  HUB_PRICE_HISTORY_RANGES,
  type HubPriceHistoryRange,
  type HubPriceHistoryResponse,
  type HubPricePoint,
} from '@beltwork/contracts'
import type { HubPriceHistory, HubPriceSteps } from '../ports/hub-price-history.js'
import type { HubRepository } from '../ports/hub-repository.js'
import type { Transactions } from '../ports/transactions.js'
import { requireConfiguredHub } from '../trade/trade-config.js'
import { TradeError } from '../trade/trade-errors.js'
import { tradedHubCommodities, type HubsConfig } from './hub-commodities.js'

/**
 * The spot price of a commodity is a step function over time, so its history is the stored rows of
 * `hub_trades`. Every bucket boundary also gets a point that carries the last price forward.
 */

interface PriceHistoryWindow {
  readonly from: Date
  readonly to: Date
  readonly bucketMs: number
}

export function priceHistoryWindow(range: HubPriceHistoryRange, now: Date): PriceHistoryWindow {
  const { durationMs, bucketMs } = HUB_PRICE_HISTORY_RANGES[range]
  return { from: new Date(now.getTime() - durationMs), to: now, bucketMs }
}

/**
 * `from`, every multiple of the bucket width since the epoch between `from` and `to`, and `to`.
 * Multiples stay in place, so a chart that polls does not shift them.
 */
export function bucketBoundaries(window: PriceHistoryWindow): Date[] {
  const fromMs = window.from.getTime()
  const toMs = window.to.getTime()
  if (!(fromMs < toMs)) {
    throw new RangeError('a price history window must end after it starts')
  }
  if (!Number.isSafeInteger(window.bucketMs) || window.bucketMs <= 0) {
    throw new RangeError('a bucket width must be a positive whole number of milliseconds')
  }

  const boundaries = [window.from]
  for (
    let boundaryMs = (Math.floor(fromMs / window.bucketMs) + 1) * window.bucketMs;
    boundaryMs < toMs;
    boundaryMs += window.bucketMs
  ) {
    boundaries.push(new Date(boundaryMs))
  }
  boundaries.push(window.to)
  return boundaries
}

/**
 * In time order. At one instant the rows come before the boundary, which shows the price after
 * them. A `retune` gives two points.
 */
export function priceHistoryPoints(
  window: PriceHistoryWindow,
  history: HubPriceSteps,
): HubPricePoint[] {
  const points: HubPricePoint[] = []
  let price = history.openingSpotPrice
  let next = 0
  for (const boundary of bucketBoundaries(window)) {
    for (; next < history.steps.length && history.steps[next].occurredAt <= boundary; next += 1) {
      const step = history.steps[next]
      const at = step.occurredAt.toISOString()
      if (step.kind === 'retune') {
        // A `retune` row always stores the price before it (`hub_trades_quantity_chk`).
        points.push({ at, spot_price_credits: step.spotPriceBefore ?? price, source: 'retune' })
      }
      points.push({ at, spot_price_credits: step.spotPriceAfter, source: step.kind })
      price = step.spotPriceAfter
    }
    points.push({ at: boundary.toISOString(), spot_price_credits: price, source: 'boundary' })
  }
  return points
}

type ReadHubPriceHistoryDeps<TTx> = {
  readonly transactions: Transactions<TTx>
  readonly hubRepository: HubRepository<TTx>
  readonly hubPriceHistory: HubPriceHistory<TTx>
}

type ReadHubPriceHistoryInput = {
  readonly hubs: HubsConfig
  readonly hubId: string
  readonly resourceId: string
  readonly range: HubPriceHistoryRange
  readonly now: Date
}

/** Reads without a lock or a write. */
export async function readHubPriceHistory<TTx>(
  deps: ReadHubPriceHistoryDeps<TTx>,
  input: ReadHubPriceHistoryInput,
): Promise<HubPriceHistoryResponse> {
  const hub = requireConfiguredHub(input, input.hubId)
  const window = priceHistoryWindow(input.range, input.now)
  const history = await deps.transactions.run(async (tx) => {
    const traded = tradedHubCommodities(
      hub,
      await deps.hubRepository.listCommodities(tx, hub.id),
    ).some((commodity) => commodity.resourceId === input.resourceId)
    return traded
      ? deps.hubPriceHistory.readPriceSteps(tx, hub.id, input.resourceId, window.from, window.to)
      : null
  })
  if (history === null) {
    throw new TradeError('commodity_not_traded')
  }

  return {
    hub_id: hub.id,
    resource_id: input.resourceId,
    range: input.range,
    from: window.from.toISOString(),
    to: window.to.toISOString(),
    bucket_ms: window.bucketMs,
    points: priceHistoryPoints(window, history),
  }
}
