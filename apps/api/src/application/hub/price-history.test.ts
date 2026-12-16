import { HUB_PRICE_HISTORY_RANGES } from '@beltwork/contracts'
import { describe, expect, it } from 'vitest'
import type { HubPriceHistory, HubPriceStep, HubPriceSteps } from '../ports/hub-price-history.js'
import type {
  HubRepository,
  StoredHubCommodity,
  StoredHubParameters,
} from '../ports/hub-repository.js'
import type { HubConfig, HubsConfig } from './hub-commodities.js'
import {
  bucketBoundaries,
  priceHistoryPoints,
  priceHistoryWindow,
  readHubPriceHistory,
} from './price-history.js'

const HOUR_MS = 3_600_000
const NOW = new Date('2026-12-16T12:30:00.000Z')

const at = (iso: string) => new Date(iso)

function step(
  kind: HubPriceStep['kind'],
  occurredAt: string,
  spotPriceAfter: number,
  spotPriceBefore: number | null = null,
): HubPriceStep {
  return { kind, occurredAt: at(occurredAt), spotPriceBefore, spotPriceAfter }
}

describe('priceHistoryWindow', () => {
  it('ends every range at the time of the request, with its length and bucket width', () => {
    for (const [range, { durationMs, bucketMs }] of Object.entries(HUB_PRICE_HISTORY_RANGES)) {
      const window = priceHistoryWindow(range as keyof typeof HUB_PRICE_HISTORY_RANGES, NOW)

      expect(window.to).toEqual(NOW)
      expect(NOW.getTime() - window.from.getTime()).toBe(durationMs)
      expect(window.bucketMs).toBe(bucketMs)
    }
  })
})

describe('bucketBoundaries', () => {
  it('gives the start, every multiple of the bucket width strictly between, and the end', () => {
    expect(
      bucketBoundaries({
        from: at('2026-12-16T09:30:00.000Z'),
        to: at('2026-12-16T12:30:00.000Z'),
        bucketMs: HOUR_MS,
      }).map((boundary) => boundary.toISOString()),
    ).toEqual([
      '2026-12-16T09:30:00.000Z',
      '2026-12-16T10:00:00.000Z',
      '2026-12-16T11:00:00.000Z',
      '2026-12-16T12:00:00.000Z',
      '2026-12-16T12:30:00.000Z',
    ])
  })

  it('does not repeat a start or an end that falls on a multiple', () => {
    expect(
      bucketBoundaries({
        from: at('2026-12-16T10:00:00.000Z'),
        to: at('2026-12-16T12:00:00.000Z'),
        bucketMs: HOUR_MS,
      }).map((boundary) => boundary.toISOString()),
    ).toEqual(['2026-12-16T10:00:00.000Z', '2026-12-16T11:00:00.000Z', '2026-12-16T12:00:00.000Z'])
  })

  it('gives the 24h range 25 or 26 boundaries, and the same full hours on two reads', () => {
    const first = bucketBoundaries(priceHistoryWindow('24h', NOW))
    const later = bucketBoundaries(priceHistoryWindow('24h', new Date(NOW.getTime() + 60_000)))

    expect(first).toHaveLength(26)
    expect(first.slice(1, -1)).toEqual(later.slice(1, -1))
    expect(
      bucketBoundaries(priceHistoryWindow('24h', at('2026-12-16T12:00:00.000Z'))),
    ).toHaveLength(25)
  })

  it('refuses an empty window and a bucket width that is not a positive whole number', () => {
    expect(() => bucketBoundaries({ from: NOW, to: NOW, bucketMs: HOUR_MS })).toThrow(RangeError)
    for (const bucketMs of [0, -1, 0.5]) {
      expect(() =>
        bucketBoundaries({ from: at('2026-12-16T10:00:00.000Z'), to: NOW, bucketMs }),
      ).toThrow(RangeError)
    }
  })
})

describe('priceHistoryPoints', () => {
  const window = {
    from: at('2026-12-16T09:30:00.000Z'),
    to: at('2026-12-16T12:30:00.000Z'),
    bucketMs: HOUR_MS,
  }

  it('draws a range without a row as a flat line at the opening price', () => {
    const points = priceHistoryPoints(window, { openingSpotPrice: 95.5, steps: [] })

    expect(points).toHaveLength(5)
    expect(points.every((point) => point.source === 'boundary')).toBe(true)
    expect(points.every((point) => point.spot_price_credits === 95.5)).toBe(true)
    expect(points.at(0)?.at).toBe(window.from.toISOString())
    expect(points.at(-1)?.at).toBe(window.to.toISOString())
  })

  it('gives one point per trade, two per retune, and carries the last price to each boundary', () => {
    const history: HubPriceSteps = {
      openingSpotPrice: 100,
      steps: [
        step('sale', '2026-12-16T09:45:00.000Z', 90),
        step('purchase', '2026-12-16T10:00:00.000Z', 93),
        step('retune', '2026-12-16T11:15:00.000Z', 110, 93),
        step('sale', '2026-12-16T11:15:00.000Z', 104),
        step('purchase', '2026-12-16T12:30:00.000Z', 107),
      ],
    }

    expect(
      priceHistoryPoints(window, history).map((point) => [
        point.at.slice(11, 16),
        point.source,
        point.spot_price_credits,
      ]),
    ).toEqual([
      ['09:30', 'boundary', 100],
      ['09:45', 'sale', 90],
      ['10:00', 'purchase', 93],
      ['10:00', 'boundary', 93],
      ['11:00', 'boundary', 93],
      ['11:15', 'retune', 93],
      ['11:15', 'retune', 110],
      ['11:15', 'sale', 104],
      ['12:00', 'boundary', 104],
      ['12:30', 'purchase', 107],
      ['12:30', 'boundary', 107],
    ])
  })
})

describe('readHubPriceHistory', () => {
  const PARAMETERS: StoredHubParameters = {
    targetStock: 10_000,
    maxStock: 20_000,
    basePrice: 100,
    elasticity: 1,
    spread: 0.1,
    hubBuys: true,
  }
  const HUB: HubConfig = {
    id: 'ares_depot',
    name: 'Ares Freight Depot',
    operator: 'mars',
    x: 300,
    y: 400,
    commodities: [
      { resource_id: 'water', target_stock: 10_000, max_stock: 20_000, base_price: 100 },
      { resource_id: 'metals', target_stock: 10_000, max_stock: 20_000, base_price: 100 },
    ],
  }
  const HUBS: HubsConfig = {
    defaults: { elasticity: 1, spread: 0.1 },
    min_commission_rate: 0,
    default_price_tolerance_permille: 10,
    market_guards: { max_trade_ratio: 0.2, max_player_buy_ratio: 0.5, buy_window_hours: 24 },
    freighter_slot_stat: 'max_active_freighters',
    commission_rate_stat: 'commission_rate',
    hubs: [HUB],
  }
  const stored = (resourceId: string): StoredHubCommodity => ({
    hubId: HUB.id,
    resourceId,
    stock: 10_000,
    parameters: PARAMETERS,
  })

  /** Read-only ports over the stored commodities, which record the history reads. */
  function ports(commodities: readonly StoredHubCommodity[], history: HubPriceSteps | null) {
    const reads: string[] = []
    const refuse = (name: string) => () => Promise.reject(new Error(`${name} is a write`))
    const hubRepository: HubRepository<'tx'> = {
      ensureHub: refuse('ensureHub'),
      lockHub: refuse('lockHub'),
      listCommodities: (_tx, hubId) =>
        Promise.resolve(commodities.filter((commodity) => commodity.hubId === hubId)),
      insertCommodity: refuse('insertCommodity'),
      updateParameters: refuse('updateParameters'),
      updateStock: refuse('updateStock'),
      appendTrades: refuse('appendTrades'),
    }
    const hubPriceHistory: HubPriceHistory<'tx'> = {
      readPriceSteps: (_tx, hubId, resourceId, from, to) => {
        reads.push(`${hubId}/${resourceId} ${from.toISOString()} ${to.toISOString()}`)
        return Promise.resolve(history)
      },
      readMarketWindows: refuse('readMarketWindows'),
    }
    return {
      reads,
      deps: {
        transactions: { run: <T>(work: (tx: 'tx') => Promise<T>) => work('tx') },
        hubRepository,
        hubPriceHistory,
      },
    }
  }

  const input = { hubs: HUBS, hubId: HUB.id, resourceId: 'water', range: '7d', now: NOW } as const

  it('reads the range that ends now and answers its points', async () => {
    const history: HubPriceSteps = {
      openingSpotPrice: 100,
      steps: [step('sale', '2026-12-15T08:00:00.000Z', 90)],
    }
    const { deps, reads } = ports([stored('water')], history)

    const response = await readHubPriceHistory(deps, input)

    const window = priceHistoryWindow('7d', NOW)
    expect(reads).toEqual([`ares_depot/water ${window.from.toISOString()} ${NOW.toISOString()}`])
    expect(response).toEqual({
      hub_id: 'ares_depot',
      resource_id: 'water',
      range: '7d',
      from: window.from.toISOString(),
      to: NOW.toISOString(),
      bucket_ms: 6 * HOUR_MS,
      points: priceHistoryPoints(window, history),
    })
  })

  it('answers hub_not_found for a hub the config does not list', async () => {
    const { deps, reads } = ports([stored('water')], { openingSpotPrice: 100, steps: [] })

    await expect(readHubPriceHistory(deps, { ...input, hubId: 'nowhere' })).rejects.toMatchObject({
      code: 'hub_not_found',
    })
    expect(reads).toEqual([])
  })

  it('answers commodity_not_traded for a commodity the hub does not list or has not stored', async () => {
    const { deps, reads } = ports([stored('water'), stored('helium_3')], {
      openingSpotPrice: 100,
      steps: [],
    })

    for (const resourceId of ['helium_3', 'metals', 'unknown']) {
      await expect(readHubPriceHistory(deps, { ...input, resourceId })).rejects.toMatchObject({
        code: 'commodity_not_traded',
      })
    }
    expect(reads).toEqual([])
  })

  it('answers commodity_not_traded when the history finds no stored commodity', async () => {
    const { deps } = ports([stored('water')], null)

    await expect(readHubPriceHistory(deps, input)).rejects.toMatchObject({
      code: 'commodity_not_traded',
    })
  })
})
