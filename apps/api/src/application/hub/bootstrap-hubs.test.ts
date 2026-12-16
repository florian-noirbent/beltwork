import { spotPrice } from '@beltwork/domain'
import { describe, expect, it } from 'vitest'
import type {
  HubRepository,
  HubTradeRecord,
  StoredHubCommodity,
  StoredHubParameters,
} from '../ports/hub-repository.js'
import { bootstrapHubs, describeBootstrapHubsReport } from './bootstrap-hubs.js'
import type { HubConfig, HubsConfig } from './hub-commodities.js'

/**
 * Unit tests of the hub step of the world bootstrap against an in-memory repository. The Postgres
 * adapter and the whole bootstrap are covered by `services/hub.service.test.ts` and
 * `services/world-bootstrap.service.test.ts`.
 */

const T0 = new Date('2026-12-15T10:00:00.000Z')

/** The in-memory hub state, and the calls of the transaction that is running, in order. */
class InMemoryHubs implements HubRepository<string[]> {
  readonly hubs = new Set<string>()
  readonly accounts = new Set<string>()
  readonly commodities = new Map<string, StoredHubCommodity>()
  readonly trades: HubTradeRecord[] = []
  readonly transactions: string[][] = []

  readonly runner = {
    run: async <T>(work: (tx: string[]) => Promise<T>): Promise<T> => {
      const calls: string[] = []
      this.transactions.push(calls)
      return work(calls)
    },
  }

  ensureHub(tx: string[], hubId: string): Promise<boolean> {
    tx.push(`ensureHub ${hubId}`)
    this.accounts.add(hubId)
    if (this.hubs.has(hubId)) {
      return Promise.resolve(false)
    }
    this.hubs.add(hubId)
    return Promise.resolve(true)
  }

  lockHub(tx: string[], hubId: string): Promise<boolean> {
    tx.push(`lockHub ${hubId}`)
    return Promise.resolve(this.hubs.has(hubId))
  }

  listCommodities(tx: string[], hubId: string | null): Promise<StoredHubCommodity[]> {
    tx.push(`listCommodities ${String(hubId)}`)
    return Promise.resolve(
      [...this.commodities.values()].filter((row) => hubId === null || row.hubId === hubId),
    )
  }

  insertCommodity(tx: string[], commodity: StoredHubCommodity): Promise<void> {
    tx.push(`insertCommodity ${commodity.hubId}/${commodity.resourceId}`)
    this.commodities.set(key(commodity.hubId, commodity.resourceId), commodity)
    return Promise.resolve()
  }

  updateParameters(
    tx: string[],
    hubId: string,
    resourceId: string,
    parameters: StoredHubParameters,
  ): Promise<void> {
    tx.push(`updateParameters ${hubId}/${resourceId}`)
    const row = this.commodities.get(key(hubId, resourceId))
    if (row) {
      this.commodities.set(key(hubId, resourceId), { ...row, parameters })
    }
    return Promise.resolve()
  }

  updateStock(tx: string[], hubId: string, resourceId: string, stock: number): Promise<void> {
    tx.push(`updateStock ${hubId}/${resourceId}`)
    const row = this.commodities.get(key(hubId, resourceId))
    if (row) {
      this.commodities.set(key(hubId, resourceId), { ...row, stock })
    }
    return Promise.resolve()
  }

  appendTrades(tx: string[], records: readonly HubTradeRecord[]): Promise<void> {
    tx.push(`appendTrades ${records.length}`)
    this.trades.push(...records)
    return Promise.resolve()
  }

  deps() {
    return { transactions: this.runner, hubRepository: this }
  }

  stock(hubId: string, resourceId: string): number | undefined {
    return this.commodities.get(key(hubId, resourceId))?.stock
  }
}

function key(hubId: string, resourceId: string): string {
  return `${hubId}/${resourceId}`
}

const ARES: HubConfig = {
  id: 'ares_depot',
  name: 'Ares Freight Depot',
  operator: 'mars',
  x: 0,
  y: 0,
  commodities: [
    { resource_id: 'water', target_stock: 100, max_stock: 200, base_price: 50 },
    { resource_id: 'metals', target_stock: 40, max_stock: 90, base_price: 80 },
  ],
}

const RELAY: HubConfig = {
  id: 'tranquility_relay',
  name: 'Tranquility Relay',
  operator: 'moon',
  x: 5,
  y: 5,
  commodities: [{ resource_id: 'water', target_stock: 300, max_stock: 600, base_price: 30 }],
}

function config(...hubs: HubConfig[]): HubsConfig {
  return {
    defaults: { elasticity: 1, spread: 0.1 },
    min_commission_rate: 0,
    default_price_tolerance_permille: 10,
    market_guards: { max_trade_ratio: 0.2, max_player_buy_ratio: 0.5, buy_window_hours: 24 },
    freighter_slot_stat: 'max_active_freighters',
    commission_rate_stat: 'commission_rate',
    hubs,
  }
}

/** `ARES` with one commodity changed. */
function aresWith(change: Partial<HubConfig['commodities'][number]>): HubConfig {
  const [water, metals] = ARES.commodities
  return { ...ARES, commodities: [{ ...water, ...change }, metals] }
}

describe('bootstrapHubs', () => {
  it('creates every hub with its account, and its commodities at target stock, one transaction per hub', async () => {
    const state = new InMemoryHubs()

    const report = await bootstrapHubs(state.deps(), {
      hubs: config(ARES, RELAY),
      effectiveAt: T0,
    })

    expect(report).toEqual({
      createdHubs: ['ares_depot', 'tranquility_relay'],
      createdCommodities: 3,
      retunedCommodities: [],
    })
    expect([...state.accounts]).toEqual(['ares_depot', 'tranquility_relay'])
    expect(state.stock('ares_depot', 'water')).toBe(100)
    expect(state.stock('ares_depot', 'metals')).toBe(40)
    expect(state.stock('tranquility_relay', 'water')).toBe(300)
    expect(state.trades).toEqual([])
    expect(state.transactions).toEqual([
      [
        'ensureHub ares_depot',
        'lockHub ares_depot',
        'listCommodities ares_depot',
        'insertCommodity ares_depot/water',
        'insertCommodity ares_depot/metals',
        'appendTrades 0',
      ],
      [
        'ensureHub tranquility_relay',
        'lockHub tranquility_relay',
        'listCommodities tranquility_relay',
        'insertCommodity tranquility_relay/water',
        'appendTrades 0',
      ],
    ])
    expect(describeBootstrapHubsReport(report)).toBe(
      'Hubs: created 2 hubs and 3 commodities, retuned 0 commodities.',
    )
  })

  it('changes nothing on a second run with the same config', async () => {
    const state = new InMemoryHubs()
    await bootstrapHubs(state.deps(), { hubs: config(ARES, RELAY), effectiveAt: T0 })
    const before = structuredClone([...state.commodities.values()])

    const report = await bootstrapHubs(state.deps(), { hubs: config(ARES, RELAY), effectiveAt: T0 })

    expect(report).toEqual({ createdHubs: [], createdCommodities: 0, retunedCommodities: [] })
    expect([...state.commodities.values()]).toEqual(before)
    expect(state.trades).toEqual([])
    expect(describeBootstrapHubsReport(report)).toBe('Hubs: nothing to create or retune.')
  })

  it('adds a hub and a commodity added to the config, and keeps a stock that trades moved', async () => {
    const state = new InMemoryHubs()
    await bootstrapHubs(state.deps(), {
      hubs: config({ ...ARES, commodities: [ARES.commodities[0]] }),
      effectiveAt: T0,
    })
    state.commodities.set(key('ares_depot', 'water'), {
      ...state.commodities.get(key('ares_depot', 'water'))!,
      stock: 7,
    })

    const report = await bootstrapHubs(state.deps(), { hubs: config(ARES, RELAY), effectiveAt: T0 })

    expect(report).toMatchObject({
      createdHubs: ['tranquility_relay'],
      createdCommodities: 2,
      retunedCommodities: [],
    })
    expect(state.stock('ares_depot', 'water')).toBe(7)
    expect(state.stock('ares_depot', 'metals')).toBe(40)
    expect(state.stock('tranquility_relay', 'water')).toBe(300)
  })

  it.each([
    ['target_stock', { target_stock: 150 }],
    ['max_stock', { max_stock: 120 }],
    ['base_price', { base_price: 60 }],
    ['elasticity', { elasticity: 0.5 }],
    ['spread', { spread: 0.2 }],
    ['hub_buys', { hub_buys: false }],
  ])(
    'on a changed %s, stores the new parameters, keeps the stock and writes one retune row',
    async (_label, change) => {
      const state = new InMemoryHubs()
      await bootstrapHubs(state.deps(), { hubs: config(ARES), effectiveAt: T0 })
      const moved = state.commodities.get(key('ares_depot', 'water'))!
      state.commodities.set(key('ares_depot', 'water'), { ...moved, stock: 130 })
      const later = new Date(T0.getTime() + 3_600_000)
      const retuned = aresWith(change)

      const report = await bootstrapHubs(state.deps(), {
        hubs: config(retuned),
        effectiveAt: later,
      })

      const after = state.commodities.get(key('ares_depot', 'water'))!
      expect(after.stock).toBe(130)
      const spotPriceBefore = spotPrice(moved.parameters, 130)
      const spotPriceAfter = spotPrice(after.parameters, 130)
      expect(report.retunedCommodities).toEqual([
        { hubId: 'ares_depot', resourceId: 'water', spotPriceBefore, spotPriceAfter },
      ])
      expect(state.trades).toEqual([
        {
          hubId: 'ares_depot',
          resourceId: 'water',
          kind: 'retune',
          quantity: 0,
          totalCredits: 0,
          stockAfter: 130,
          spotPriceBefore,
          spotPriceAfter,
          previousParameters: moved.parameters,
          occurredAt: later,
        },
      ])
      expect(describeBootstrapHubsReport(report)).toBe(
        'Hubs: created 0 hubs and 0 commodities, retuned 1 commodity (ares_depot/water).',
      )

      const again = await bootstrapHubs(state.deps(), { hubs: config(retuned), effectiveAt: later })
      expect(again.retunedCommodities).toEqual([])
      expect(state.trades).toHaveLength(1)
    },
  )

  it('keeps the stock when the new max_stock is below it', async () => {
    const state = new InMemoryHubs()
    await bootstrapHubs(state.deps(), { hubs: config(ARES), effectiveAt: T0 })

    await bootstrapHubs(state.deps(), {
      hubs: config(aresWith({ target_stock: 20, max_stock: 50 })),
      effectiveAt: T0,
    })

    expect(state.stock('ares_depot', 'water')).toBe(100)
    expect(state.commodities.get(key('ares_depot', 'water'))?.parameters.maxStock).toBe(50)
  })

  it('keeps the rows of a commodity removed from the config, untouched', async () => {
    const state = new InMemoryHubs()
    await bootstrapHubs(state.deps(), { hubs: config(ARES), effectiveAt: T0 })
    const metals = state.commodities.get(key('ares_depot', 'metals'))

    const report = await bootstrapHubs(state.deps(), {
      hubs: config({ ...ARES, commodities: [ARES.commodities[0]] }),
      effectiveAt: T0,
    })

    expect(report).toEqual({ createdHubs: [], createdCommodities: 0, retunedCommodities: [] })
    expect(state.commodities.get(key('ares_depot', 'metals'))).toEqual(metals)
  })

  it('keeps the rows of a hub removed from the config, and restores both when they are listed again', async () => {
    const state = new InMemoryHubs()
    await bootstrapHubs(state.deps(), { hubs: config(ARES, RELAY), effectiveAt: T0 })
    const water = state.commodities.get(key('ares_depot', 'water'))!
    state.commodities.set(key('ares_depot', 'water'), { ...water, stock: 130 })

    const removed = await bootstrapHubs(state.deps(), { hubs: config(RELAY), effectiveAt: T0 })

    expect(removed).toEqual({ createdHubs: [], createdCommodities: 0, retunedCommodities: [] })
    expect(state.hubs.has('ares_depot')).toBe(true)
    expect(state.stock('ares_depot', 'water')).toBe(130)

    const listedAgain = await bootstrapHubs(state.deps(), {
      hubs: config(aresWith({ base_price: 60 }), RELAY),
      effectiveAt: T0,
    })

    expect(listedAgain.createdHubs).toEqual([])
    expect(listedAgain.createdCommodities).toBe(0)
    expect(listedAgain.retunedCommodities.map(({ resourceId }) => resourceId)).toEqual(['water'])
    expect(state.stock('ares_depot', 'water')).toBe(130)
    expect(state.commodities.get(key('ares_depot', 'water'))?.parameters.basePrice).toBe(60)
    expect(state.trades).toHaveLength(1)
  })

  it('fails when a hub cannot be locked after it was ensured', async () => {
    const state = new InMemoryHubs()
    state.lockHub = () => Promise.resolve(false)

    await expect(
      bootstrapHubs(state.deps(), { hubs: config(ARES), effectiveAt: T0 }),
    ).rejects.toThrow('hub ares_depot vanished while the world bootstrap was creating it')
  })
})
