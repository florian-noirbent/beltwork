import { describe, expect, it } from 'vitest'
import type { StoredHubCommodity, StoredHubParameters } from '../ports/hub-repository.js'
import {
  configuredHubParameters,
  hubParametersFromConfig,
  hubStateOf,
  sameHubParameters,
  tradedHubCommodities,
  type HubConfig,
  type HubsConfig,
} from './hub-commodities.js'

const PARAMETERS: StoredHubParameters = {
  targetStock: 100,
  maxStock: 200,
  basePrice: 50,
  elasticity: 1,
  spread: 0.1,
  hubBuys: true,
}

const HUB: HubConfig = {
  id: 'ares_depot',
  name: 'Ares Freight Depot',
  operator: 'mars',
  x: 10,
  y: 20,
  commodities: [
    { resource_id: 'water', target_stock: 100, max_stock: 200, base_price: 50 },
    {
      resource_id: 'rig_kits',
      target_stock: 10,
      max_stock: 30,
      base_price: 900,
      elasticity: 0.5,
      spread: 0.2,
      hub_buys: false,
    },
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

function stored(
  resourceId: string,
  overrides: Partial<StoredHubCommodity> = {},
): StoredHubCommodity {
  return { hubId: HUB.id, resourceId, stock: 7, parameters: PARAMETERS, ...overrides }
}

describe('hubParametersFromConfig', () => {
  it('renames every value, hub_buys included', () => {
    expect(
      hubParametersFromConfig({
        target_stock: 1,
        max_stock: 2,
        base_price: 3,
        elasticity: 0.4,
        spread: 0.5,
        hub_buys: false,
      }),
    ).toEqual({
      targetStock: 1,
      maxStock: 2,
      basePrice: 3,
      elasticity: 0.4,
      spread: 0.5,
      hubBuys: false,
    })
  })
})

describe('configuredHubParameters', () => {
  it('applies the defaults to each commodity, in the order of the config', () => {
    expect(configuredHubParameters(HUBS, HUB)).toEqual([
      { resourceId: 'water', parameters: PARAMETERS },
      {
        resourceId: 'rig_kits',
        parameters: {
          targetStock: 10,
          maxStock: 30,
          basePrice: 900,
          elasticity: 0.5,
          spread: 0.2,
          hubBuys: false,
        },
      },
    ])
  })
})

describe('sameHubParameters', () => {
  it('is true for equal values', () => {
    expect(sameHubParameters(PARAMETERS, { ...PARAMETERS })).toBe(true)
  })

  it.each<[keyof StoredHubParameters, StoredHubParameters[keyof StoredHubParameters]]>([
    ['targetStock', 101],
    ['maxStock', 201],
    ['basePrice', 51],
    ['elasticity', 1.0000001],
    ['spread', 0.11],
    ['hubBuys', false],
  ])('is false when %s differs', (key, value) => {
    expect(sameHubParameters(PARAMETERS, { ...PARAMETERS, [key]: value })).toBe(false)
  })
})

describe('tradedHubCommodities', () => {
  it('keeps the stored commodities the config lists, in the order of the config', () => {
    const water = stored('water')
    const rigKits = stored('rig_kits', { stock: 3 })

    expect(tradedHubCommodities(HUB, [rigKits, water])).toEqual([water, rigKits])
  })

  it('leaves out a stored commodity the config no longer lists, one not stored yet, and other hubs', () => {
    const water = stored('water')

    expect(
      tradedHubCommodities(HUB, [
        water,
        stored('helium_3'),
        { ...stored('rig_kits'), hubId: 'tranquility_relay' },
      ]),
    ).toEqual([water])
  })
})

describe('hubStateOf', () => {
  it('maps the traded commodities to the state the domain prices', () => {
    const state = hubStateOf(HUB, [stored('water', { stock: 42 }), stored('helium_3')])

    expect([...state.entries()]).toEqual([['water', { parameters: PARAMETERS, stock: 42 }]])
  })
})
