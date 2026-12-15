import { askPrice, bidPrice, priceRange, spotPrice } from '@beltwork/domain'
import { describe, expect, it } from 'vitest'
import type {
  HubRepository,
  StoredHubCommodity,
  StoredHubParameters,
} from '../ports/hub-repository.js'
import type { HubConfig, HubsConfig } from './hub-commodities.js'
import { readHubMarket, toHubCommodityResponse } from './hub-market.js'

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

const OTHER_HUB: HubConfig = { ...HUB, id: 'tranquility_relay', name: 'Tranquility Relay', x: 0 }

const HUBS: HubsConfig = {
  defaults: { elasticity: 1, spread: 0.1 },
  min_commission_rate: 0,
  freighter_slot_stat: 'max_active_freighters',
  commission_rate_stat: 'commission_rate',
  hubs: [HUB, OTHER_HUB],
}

function commodity(overrides: Partial<StoredHubCommodity> = {}): StoredHubCommodity {
  return { hubId: HUB.id, resourceId: 'water', stock: 12_000, parameters: PARAMETERS, ...overrides }
}

/** Ports that serve `rows` and record each call, to show that the read writes nothing. */
function readOnlyPorts(rows: readonly StoredHubCommodity[]) {
  const calls: string[] = []
  const refuse = (name: string) => () => {
    calls.push(name)
    return Promise.reject(new Error(`${name} must not be called by a read`))
  }
  const hubRepository: HubRepository<'tx'> = {
    ensureHub: refuse('ensureHub'),
    lockHub: refuse('lockHub'),
    listCommodities: (_tx, hubId) => {
      calls.push(`listCommodities ${String(hubId)}`)
      return Promise.resolve([...rows])
    },
    insertCommodity: refuse('insertCommodity'),
    updateParameters: refuse('updateParameters'),
    updateStock: refuse('updateStock'),
    appendTrades: refuse('appendTrades'),
  }
  return {
    calls,
    deps: {
      transactions: { run: <T>(work: (tx: 'tx') => Promise<T>) => work('tx') },
      hubRepository,
    },
  }
}

describe('toHubCommodityResponse', () => {
  it('shows the estimates of the stored stock under the stored parameters', () => {
    const range = priceRange(PARAMETERS)

    expect(toHubCommodityResponse(commodity())).toEqual({
      resource_id: 'water',
      hub_buys: true,
      stock_units: 12_000,
      target_stock_units: 10_000,
      max_stock_units: 20_000,
      spot_price_credits: spotPrice(PARAMETERS, 12_000),
      bid_price_credits: bidPrice(PARAMETERS, 12_000),
      ask_price_credits: askPrice(PARAMETERS, 12_000),
      price_range: { lowest_bid_credits: range.lowestBid, highest_ask_credits: range.highestAsk },
      max_sale_units: 8_000,
      max_purchase_units: 12_000,
    })
  })

  it('shows that the hub buys nothing of a commodity it does not buy, and prices its purchases', () => {
    const sellOnly = commodity({ parameters: { ...PARAMETERS, hubBuys: false } })

    expect(toHubCommodityResponse(sellOnly)).toMatchObject({
      hub_buys: false,
      bid_price_credits: null,
      ask_price_credits: askPrice(PARAMETERS, 12_000),
      price_range: {
        lowest_bid_credits: null,
        highest_ask_credits: priceRange(PARAMETERS).highestAsk,
      },
      max_sale_units: 0,
      max_purchase_units: 12_000,
    })
  })

  it('shows that the hub buys nothing above max_stock, and sells the whole stock', () => {
    expect(toHubCommodityResponse(commodity({ stock: 25_000 }))).toMatchObject({
      hub_buys: true,
      stock_units: 25_000,
      max_sale_units: 0,
      max_purchase_units: 25_000,
    })
  })
})

describe('readHubMarket', () => {
  it('lists every configured hub in config order, with its traded commodities and distance', async () => {
    const water = commodity()
    const { deps, calls } = readOnlyPorts([
      commodity({ resourceId: 'helium_3' }),
      water,
      commodity({ hubId: OTHER_HUB.id, resourceId: 'metals', stock: 1 }),
    ])

    const response = await readHubMarket(deps, { hubs: HUBS, stationPosition: { x: 0, y: 0 } })

    expect(calls).toEqual(['listCommodities null'])
    expect(
      response.hubs.map(({ id, distance_units, commodities }) => ({
        id,
        distance_units,
        resources: commodities.map((entry) => entry.resource_id),
      })),
    ).toEqual([
      { id: 'ares_depot', distance_units: 500, resources: ['water'] },
      { id: 'tranquility_relay', distance_units: 400, resources: ['metals'] },
    ])
    expect(response.hubs[0]).toMatchObject({
      name: 'Ares Freight Depot',
      operator: 'mars',
      x: 300,
      y: 400,
      commodities: [toHubCommodityResponse(water)],
    })
  })

  it('shows no distance to a reader without a station', async () => {
    const { deps } = readOnlyPorts([])

    const response = await readHubMarket(deps, { hubs: HUBS, stationPosition: null })

    expect(response.hubs.map((hub) => [hub.distance_units, hub.commodities])).toEqual([
      [null, []],
      [null, []],
    ])
  })
})
