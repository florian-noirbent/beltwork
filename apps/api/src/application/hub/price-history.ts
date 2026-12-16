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
 * The price history of a hub commodity (roadmap item `P6-08`). A spot price changes only at a trade
 * or at a change of parameters (D21), so over time it is a step function, and its history is the
 * stored rows of `hub_trades` with the price stored on each, never computed again. A chart also
 * needs a value at fixed times, so every bucket boundary gets a point that carries the last price
 * forward: no sampler and no scheduled event writes anything for it.
 */

/** The time span of a price history. */
export interface PriceHistoryWindow {
  readonly from: Date
  readonly to: Date
  /** Width of the buckets, in milliseconds. */
  readonly bucketMs: number
}

/**
 * The window of a range of `HUB_PRICE_HISTORY_RANGES` that ends at `now`.
 *
 * @param range The range.
 * @param now The time of the request.
 * @returns From `now` minus the range's length to `now`, with the range's bucket width.
 */
export function priceHistoryWindow(range: HubPriceHistoryRange, now: Date): PriceHistoryWindow {
  const { durationMs, bucketMs } = HUB_PRICE_HISTORY_RANGES[range]
  return { from: new Date(now.getTime() - durationMs), to: now, bucketMs }
}

/**
 * The bucket boundaries of a window: `from`, every multiple of the bucket width since the Unix
 * epoch that lies strictly between `from` and `to`, and `to`. Boundaries on the multiples stay
 * where they are from one request to the next, so a chart that polls does not shift them.
 *
 * @param window The window, with `from` before `to`.
 * @returns The boundaries, in time order, at least two.
 * @throws RangeError when `from` is not before `to` or the bucket width is not a positive whole
 *   number.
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
 * The points of a price history: one per row of the history (two for a `retune`: the price before
 * it, then the price after it) and one per bucket boundary, in time order. At one instant the rows
 * come before the boundary, which shows the price after them. A boundary carries the price of the
 * last row at or before it, or the opening price when there is none, so a window without a trade
 * is a flat line at the last price.
 *
 * @param window The window and its bucket width.
 * @param history The opening price at `window.from` and the rows after it, up to `window.to`, in
 *   order.
 * @returns The points, the first at `from` and the last at `to`.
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

/** What `readHubPriceHistory` needs: a transaction runner and the two hub ports. */
export type ReadHubPriceHistoryDeps<TTx> = {
  readonly transactions: Transactions<TTx>
  readonly hubRepository: HubRepository<TTx>
  readonly hubPriceHistory: HubPriceHistory<TTx>
}

/** Which history to read. */
export type ReadHubPriceHistoryInput = {
  /** `gameconfig/hubs.json`: which hubs exist and which commodities each trades. */
  readonly hubs: HubsConfig
  readonly hubId: string
  readonly resourceId: string
  readonly range: HubPriceHistoryRange
  /** The time of the request, the end of the range. */
  readonly now: Date
}

/**
 * `GET /v1/hubs/:hubId/commodities/:resource/history`: the price history of a commodity the hub
 * trades now (`tradedHubCommodities`), over a range that ends at `now`. It reads in one transaction,
 * without a lock and without a write, so it never waits for a trade. The points before `now` never
 * change: a later trade or retune only adds points, and a retune does not rewrite the prices stored
 * before it.
 *
 * @param deps Transaction runner and hub ports.
 * @param input The config, the commodity, the range and the time.
 * @returns The response body.
 * @throws TradeError `hub_not_found` for a hub the config does not list, and `commodity_not_traded`
 *   for a commodity the hub does not trade now.
 */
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
