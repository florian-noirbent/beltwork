import { loadGameCatalog } from '@beltwork/game-config/loader'
import { describe, expect, it } from 'vitest'
import {
  asteroid,
  commodity,
  contract,
  contractWeek,
  hub,
  profileWith,
  strategyWith,
  viewWith,
  type ViewOptions,
} from '../test-support/fixtures.js'
import type { BuildStep } from './build.js'
import { nextDelivery } from './delivery.js'
import { priceTrip, tripLines } from './market.js'
import { gameRules } from './rules.js'
import { bestHaul, nextTrip, purchaseNeeds, salesOffer, type TradeInput } from './trade.js'

const catalog = await loadGameCatalog()
const rules = gameRules(catalog)

function stepCosting(cost: Readonly<Record<string, number>>): BuildStep {
  return {
    building: 'storage',
    level: 2,
    buildingId: 'building-storage',
    cost: new Map(Object.entries(cost)),
    reason: '',
  }
}

function input(
  options: ViewOptions,
  {
    strategy = {},
    cost = {},
    demand = {},
    reserve = 0,
  }: {
    strategy?: Parameters<typeof strategyWith>[0]
    cost?: Readonly<Record<string, number>>
    demand?: Readonly<Record<string, number>>
    reserve?: number
  } = {},
): TradeInput {
  return {
    view: viewWith(options),
    rules,
    profile: profileWith(catalog, { water_reserve_units: reserve, storage_high_permille: 700 }),
    strategy: strategyWith(strategy),
    step: stepCosting(cost),
    demand: new Map(Object.entries(demand)),
  }
}

describe('salesOffer', () => {
  const stock = { inventory: { metals: 1000, water: 500 } }

  it('offers what the strategy sells above what it keeps, and nothing else', () => {
    expect(
      salesOffer(input(stock, { strategy: { sell: [{ resource: 'metals', keep: 100 }] } })),
    ).toEqual(new Map([['metals', 900]]))
    expect(salesOffer(input(stock))).toEqual(new Map())
  })

  it('never offers the cost of the next level nor the water reserve', () => {
    const sell = [
      { resource: 'metals', keep: 0 },
      { resource: 'water', keep: 0 },
    ]
    expect(
      salesOffer(input(stock, { strategy: { sell }, cost: { metals: 700 }, reserve: 400 })),
    ).toEqual(
      new Map([
        ['metals', 300],
        ['water', 100],
      ]),
    )
  })

  it('offers the surplus of a full storage that nothing asks for', () => {
    const keep = rules.play.surplus_keep_units
    expect(salesOffer(input({ ...stock, storageShare: 0.8 }, { demand: { water: 1 } }))).toEqual(
      new Map([['metals', 1000 - keep]]),
    )
  })

  it('keeps the stock that the strategy buys, also when the bot hauls', () => {
    const buy = [{ resource: 'metals', units: 300, max_price: 0 }]
    expect(salesOffer(input(stock, { strategy: { haul: true, buy } }))).toEqual(
      new Map([
        ['metals', 700],
        ['water', 500],
      ]),
    )
  })

  it('keeps the goods of an open contract, and offers everything when the bot hauls', () => {
    const options = {
      inventory: { rig_kits: 50, coolant_cells: 40 },
      contracts: contractWeek([contract('rig_kits')]),
    }
    expect(salesOffer(input(options, { strategy: { haul: true, deliver: ['rig_kits'] } }))).toEqual(
      new Map([['coolant_cells', 40]]),
    )
  })
})

describe('purchaseNeeds', () => {
  const market = [
    hub('ares_depot', [
      commodity('metals', 200),
      commodity('metal_plates', 550),
      commodity('station_parts', 9000),
    ]),
  ]
  const needs = (...args: Parameters<typeof input>) =>
    purchaseNeeds(input(...args)).map(({ resource, units, whole }) => [resource, units, whole])

  it('buys the materials of the next level that the station cannot make', () => {
    expect(needs({ hubs: market }, { cost: { station_parts: 4 } })).toEqual([
      ['station_parts', 4, true],
    ])
  })

  it('mines a material when that is sooner, and buys it when it is not', () => {
    const near = [asteroid('a', { metals: 1 })]
    expect(needs({ hubs: market, asteroids: near }, { cost: { metals: 100 } })).toEqual([])
    expect(needs({ hubs: market, asteroids: near }, { cost: { metals: 2000 } })).toEqual([
      ['metals', 2000, true],
    ])
  })

  it('does not buy what no hub sells or what is on its way', () => {
    expect(needs({ hubs: [] }, { cost: { station_parts: 4 } })).toEqual([])
    expect(
      needs({ hubs: market, inventory: { station_parts: 4 } }, { cost: { station_parts: 4 } }),
    ).toEqual([])
  })

  it('buys the inputs of an idle factory only when the products sell for more', () => {
    const levels = { life_support: 1, radiators: 1, refinery: 1 }
    const demand = { metal_plates: 60 }
    // 10 metals make 6 plates.
    expect(needs({ hubs: market, levels }, { demand })).toEqual([['metals', 100, false]])
    expect(needs({ hubs: market, levels, inventory: { metals: 10 } }, { demand })).toEqual([])
    const dear = [hub('h', [commodity('metals', 330), commodity('metal_plates', 550)])]
    expect(needs({ hubs: dear, levels }, { demand })).toEqual([])
  })

  it('follows the buy list up to its price', () => {
    const buy = (max_price: number) => ({
      strategy: { buy: [{ resource: 'metals', units: 500, max_price }] },
    })
    const options = { hubs: market, inventory: { metals: 100 } }
    expect(needs(options, buy(0))).toEqual([['metals', 400, false]])
    expect(needs(options, buy(210))).toEqual([['metals', 400, false]])
    expect(needs(options, buy(209))).toEqual([])
  })
})

describe('nextTrip', () => {
  const near = hub('near', [commodity('metals', 200), commodity('water', 100)])
  const best = hub('best', [commodity('metals', 220), commodity('station_parts', 9000)])
  const offerOf = (units: Readonly<Record<string, number>>) => new Map(Object.entries(units))

  it('sells at the hub that pays the most, within one freighter', () => {
    const plan = nextTrip(
      input({ hubs: [near, best], cargo: 300, inventory: { metals: 900 } }),
      offerOf({ metals: 900 }),
      [],
    )
    expect(plan?.hub.id).toBe('best')
    expect(plan?.lines).toEqual([{ resourceId: 'metals', side: 'sale', quantity: 300 }])
  })

  it('waits when the sales are not worth a freighter', () => {
    expect(nextTrip(input({ hubs: [best] }), offerOf({ metals: 10 }), [])).toBeNull()
  })

  it('goes for the material of the next level before a richer sale elsewhere', () => {
    const plan = nextTrip(
      input({ hubs: [hub('rich', [commodity('metals', 900)]), best] }),
      offerOf({ metals: 400 }),
      [{ resource: 'station_parts', units: 2, whole: true, reason: 'buys station_parts' }],
    )
    expect(plan?.hub.id).toBe('best')
    expect(plan?.lines).toEqual([{ resourceId: 'station_parts', side: 'purchase', quantity: 2 }])
  })

  it('buys a part of what may come in parts, within the budget, and nothing of the rest', () => {
    const poor = { hubs: [near], credits: 10_000 }
    const trip = (whole: boolean) =>
      nextTrip(input(poor), new Map(), [{ resource: 'metals', units: 100, whole, reason: 'r' }])
    const quantity = trip(false)?.lines[0]?.quantity ?? 0
    expect(quantity).toBeGreaterThan(20)
    // 60% of the wallet at an ask of about 210 credits.
    expect(quantity).toBeLessThanOrEqual(28)
    expect(trip(true)).toBeNull()
  })

  it('never sells and buys the same good on one trip', () => {
    // A hauler sells what it holds, and wants more metals than it holds.
    const hauler = input(
      { hubs: [best], inventory: { metals: 100 } },
      { strategy: { haul: true, buy: [{ resource: 'metals', units: 300, max_price: 0 }] } },
    )
    const lines = nextTrip(hauler, new Map([['metals', 100]]), purchaseNeeds(hauler))?.lines
    expect(lines).toMatchObject([{ resourceId: 'metals', side: 'purchase' }])
  })

  it('has limits a tolerance away from the quoted price', () => {
    const { view } = input({ hubs: [best] })
    const quote = priceTrip(view, best, [
      { resourceId: 'metals', side: 'sale', quantity: 100 },
      { resourceId: 'station_parts', side: 'purchase', quantity: 1 },
    ])
    if (quote === null) {
      throw new Error('no quote')
    }
    const [sale, purchase] = tripLines(rules, quote)
    expect(sale?.limit_total_credits).toBeLessThan(quote.lines[0]?.totalCredits ?? 0)
    expect(purchase?.limit_total_credits).toBeGreaterThan(quote.lines[1]?.totalCredits ?? 0)
  })
})

describe('bestHaul', () => {
  const cheap = hub('cheap', [commodity('water', 100), commodity('metals', 200)])

  it('buys where a good is cheap when another hub pays enough more', () => {
    const plan = bestHaul(input({ hubs: [cheap, hub('dear', [commodity('water', 200)])] }))
    expect(plan).toMatchObject({ hub: { id: 'cheap' }, reason: 'hauls water from cheap to dear' })
    expect(plan?.lines).toEqual([{ resourceId: 'water', side: 'purchase', quantity: 500 }])
  })

  it('stays home without a gap or without the credits for a load', () => {
    const dear = hub('dear', [commodity('water', 200)])
    expect(bestHaul(input({ hubs: [cheap, hub('same', [commodity('water', 105)])] }))).toBeNull()
    expect(bestHaul(input({ hubs: [cheap, dear], credits: 1000 }))).toBeNull()
  })
})

describe('nextDelivery', () => {
  const deliver = { strategy: { deliver: ['rig_kits', 'station_parts'] } }
  const week = (...options: Parameters<typeof contractWeek>) => ({
    contracts: contractWeek(...options),
  })
  const both = [
    contract('rig_kits', { reward_per_unit_credits: 8000 }),
    contract('station_parts', { reward_per_unit_credits: 11_000 }),
  ]

  it('fills a freighter with the best reward first', () => {
    const plan = nextDelivery(
      input({ cargo: 60, inventory: { rig_kits: 50, station_parts: 40 }, ...week(both) }, deliver),
    )
    expect(plan).toMatchObject({
      lines: [
        { contractId: 'contract-station_parts', resource: 'station_parts', quantity: 40 },
        { contractId: 'contract-rig_kits', resource: 'rig_kits', quantity: 20 },
      ],
      rewardCredits: 600_000,
    })
  })

  it('waits for a load, except to fill the contract or on the last chance of the week', () => {
    const small = { inventory: { rig_kits: 5 } }
    expect(nextDelivery(input({ ...small, ...week(both) }, deliver))).toBeNull()
    expect(
      nextDelivery(input({ ...small, ...week(both, { lastDeliveryHours: 3 }) }, deliver))?.reason,
    ).toContain('last chance')
    const almost = [contract('rig_kits', { committed_units: 997 })]
    expect(nextDelivery(input({ ...small, ...week(almost) }, deliver))?.lines[0]?.quantity).toBe(3)
  })

  it('keeps what the next level costs, and leaves other contracts alone', () => {
    const stock = { inventory: { rig_kits: 50 }, ...week(both) }
    expect(
      nextDelivery(input(stock, { ...deliver, cost: { rig_kits: 8 } }))?.lines[0]?.quantity,
    ).toBe(42)
    expect(nextDelivery(input(stock))).toBeNull()
  })

  it.each([
    ['the dock is too small', week(both, { mayDeliver: false })],
    ['the cycler is out of reach', week(both, { lastDeliveryHours: null })],
    ['its last departure is over', week(both, { lastDeliveryHours: -1 })],
    ['the week has no contracts', { contracts: null }],
    ['no freighter is free', { ...week(both), freighters: 0 }],
  ])('does not deliver when %s', (_reason, options) => {
    expect(nextDelivery(input({ inventory: { rig_kits: 500 }, ...options }, deliver))).toBeNull()
  })
})
