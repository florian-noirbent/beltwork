import { spotPrice } from '@beltwork/domain'
import { asc, eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { db } from '../db/client.js'
import { accounts, hubCommodities, hubs, hubTrades } from '../db/schema.js'
import {
  bootstrapTestHubs,
  commitTestHubTrade,
  hubsConfigWith,
  testHubsConfig,
} from '../test/hubFixtures.js'
import { createTestClock } from '../test/testClock.js'
import { clearTestDatabase } from '../test/testDatabase.js'
import { testGameCatalog, testGameConfig } from '../test/testGameConfig.js'
import { getHubMarketForPlayer } from './hub.service.js'

/**
 * The hub step of the world bootstrap on the real database (`bootstrapHubs` with the Drizzle
 * ports), with the stocks moved by trades in between, and the read model behind `GET /v1/hubs`.
 */

const runDbTests = process.env.RUN_DB_TESTS === '1'
const T0 = new Date('2026-12-15T10:00:00.000Z')
const T1 = new Date('2026-12-15T12:00:00.000Z')
const HUB_ID = 'ares_depot'
const RESOURCE_ID = 'water'

/** Every row of the hub state, in a stable order. */
async function snapshotHubState() {
  return {
    hubs: await db.select().from(hubs).orderBy(asc(hubs.id)),
    commodities: await db
      .select()
      .from(hubCommodities)
      .orderBy(asc(hubCommodities.hubId), asc(hubCommodities.resourceId)),
    accounts: await db
      .select()
      .from(accounts)
      .where(eq(accounts.kind, 'hub'))
      .orderBy(asc(accounts.id)),
    trades: await db.select().from(hubTrades).orderBy(asc(hubTrades.id)),
  }
}

async function storedCommodity(hubId: string, resourceId: string) {
  const rows = await db.select().from(hubCommodities).where(eq(hubCommodities.hubId, hubId))
  const row = rows.find((candidate) => candidate.resourceId === resourceId)
  if (!row) {
    throw new Error(`no row for ${hubId}/${resourceId}`)
  }
  return row
}

function configuredWater() {
  const commodity = testHubsConfig.hubs
    .find((hub) => hub.id === HUB_ID)
    ?.commodities.find((candidate) => candidate.resource_id === RESOURCE_ID)
  if (!commodity) {
    throw new Error(`${HUB_ID} does not list ${RESOURCE_ID}`)
  }
  return commodity
}

describe.runIf(runDbTests)('hub state bootstrap on the database', () => {
  it('creates every configured hub, its account and its commodities at target stock', async () => {
    await clearTestDatabase()

    const report = await bootstrapTestHubs()

    const state = await snapshotHubState()
    expect(report.createdHubs).toEqual(testHubsConfig.hubs.map((hub) => hub.id))
    expect(state.hubs.map((hub) => hub.id)).toEqual(testHubsConfig.hubs.map((hub) => hub.id).sort())
    expect(state.accounts.map((account) => account.hubId).sort()).toEqual(
      state.hubs.map((hub) => hub.id),
    )
    const configured = testHubsConfig.hubs.flatMap((hub) =>
      hub.commodities.map((commodity) => ({
        hubId: hub.id,
        resourceId: commodity.resource_id,
        stock: commodity.target_stock,
      })),
    )
    expect(report.createdCommodities).toBe(configured.length)
    expect(
      state.commodities.map(({ hubId, resourceId, stock }) => ({ hubId, resourceId, stock })),
    ).toEqual(expect.arrayContaining(configured))
    expect(state.commodities).toHaveLength(configured.length)
    expect(state.trades).toEqual([])
  })

  it('changes nothing when run again, after trades moved a stock', async () => {
    await clearTestDatabase()
    await bootstrapTestHubs()
    await commitTestHubTrade(HUB_ID, [{ resourceId: RESOURCE_ID, side: 'sale', quantity: 500 }], T0)
    const before = await snapshotHubState()

    const report = await bootstrapTestHubs(testHubsConfig, T1)

    expect(report).toEqual({ createdHubs: [], createdCommodities: 0, retunedCommodities: [] })
    expect(await snapshotHubState()).toEqual(before)
  })

  it('adds a hub that was added to the config on the next run', async () => {
    await clearTestDatabase()
    await bootstrapTestHubs()
    const [first] = testHubsConfig.hubs
    const added = { ...first, id: 'phobos_yard', name: 'Phobos Yard' }

    const report = await bootstrapTestHubs({
      ...testHubsConfig,
      hubs: [...testHubsConfig.hubs, added],
    })

    expect(report.createdHubs).toEqual(['phobos_yard'])
    expect(report.createdCommodities).toBe(added.commodities.length)
    const state = await snapshotHubState()
    expect(state.hubs.map((hub) => hub.id)).toContain('phobos_yard')
    expect(state.accounts.map((account) => account.hubId)).toContain('phobos_yard')
  })

  it.each([
    [
      'target_stock',
      (water: ReturnType<typeof configuredWater>) => ({ target_stock: water.target_stock + 1_000 }),
    ],
    [
      'max_stock',
      (water: ReturnType<typeof configuredWater>) => ({ max_stock: water.max_stock + 1_000 }),
    ],
    [
      'base_price',
      (water: ReturnType<typeof configuredWater>) => ({ base_price: water.base_price + 10 }),
    ],
    ['elasticity', () => ({ elasticity: 0.5 })],
    ['spread', () => ({ spread: 0.2 })],
  ])(
    'after trades, a changed %s keeps the stock and writes one retune row, and a second run changes nothing',
    async (_label, change) => {
      await clearTestDatabase()
      await bootstrapTestHubs()
      const [sale] = await commitTestHubTrade(
        HUB_ID,
        [{ resourceId: RESOURCE_ID, side: 'sale', quantity: 1_234 }],
        T0,
      )
      const moved = await storedCommodity(HUB_ID, RESOURCE_ID)
      const retunedConfig = hubsConfigWith(HUB_ID, RESOURCE_ID, change(configuredWater()))

      const report = await bootstrapTestHubs(retunedConfig, T1)

      const after = await storedCommodity(HUB_ID, RESOURCE_ID)
      expect(after.stock).toBe(sale.stockAfter)
      expect(after).not.toEqual(moved)
      const oldParameters = {
        targetStock: moved.targetStock,
        maxStock: moved.maxStock,
        basePrice: moved.basePrice,
        elasticity: moved.elasticity,
        spread: moved.spread,
      }
      const newParameters = {
        targetStock: after.targetStock,
        maxStock: after.maxStock,
        basePrice: after.basePrice,
        elasticity: after.elasticity,
        spread: after.spread,
      }
      const spotPriceBefore = spotPrice(oldParameters, moved.stock)
      const spotPriceAfter = spotPrice(newParameters, moved.stock)
      expect(report.retunedCommodities).toEqual([
        { hubId: HUB_ID, resourceId: RESOURCE_ID, spotPriceBefore, spotPriceAfter },
      ])
      const trades = await db.select().from(hubTrades).orderBy(asc(hubTrades.id))
      expect(trades).toEqual([
        expect.objectContaining({ kind: 'sale', quantity: 1_234, stockAfter: moved.stock }),
        {
          id: expect.any(Number) as number,
          hubId: HUB_ID,
          resourceId: RESOURCE_ID,
          kind: 'retune',
          quantity: 0,
          totalCredits: 0,
          stockAfter: moved.stock,
          spotPriceBefore,
          spotPriceAfter,
          previousTargetStock: moved.targetStock,
          previousMaxStock: moved.maxStock,
          previousBasePrice: moved.basePrice,
          previousElasticity: moved.elasticity,
          previousSpread: moved.spread,
          previousHubBuys: moved.hubBuys,
          occurredAt: T1,
        },
      ])

      const before = await snapshotHubState()
      const again = await bootstrapTestHubs(retunedConfig, T1)
      expect(again.retunedCommodities).toEqual([])
      expect(await snapshotHubState()).toEqual(before)
    },
  )

  it('keeps the stock of a commodity and of a hub removed from the config, unlisted and not traded, and lists them again with it', async () => {
    await clearTestDatabase()
    await bootstrapTestHubs()
    const [sale] = await commitTestHubTrade(
      HUB_ID,
      [{ resourceId: RESOURCE_ID, side: 'sale', quantity: 750 }],
      T0,
    )
    const before = await snapshotHubState()
    const withoutCommodity: typeof testHubsConfig = {
      ...testHubsConfig,
      hubs: testHubsConfig.hubs.map((hub) =>
        hub.id !== HUB_ID
          ? hub
          : {
              ...hub,
              commodities: hub.commodities.filter(
                (commodity) => commodity.resource_id !== RESOURCE_ID,
              ),
            },
      ),
    }
    const withoutHub: typeof testHubsConfig = {
      ...testHubsConfig,
      hubs: testHubsConfig.hubs.filter((hub) => hub.id !== HUB_ID),
    }
    const reader = '00000000-0000-4000-8000-000000000000'
    const marketOf = (hubs: typeof testHubsConfig) =>
      getHubMarketForPlayer(
        {
          db,
          catalog: { ...testGameCatalog, config: { ...testGameCatalog.config, hubs } },
          tradeDock: testGameConfig.tradeDock,
          clock: createTestClock(T1),
        },
        reader,
      )

    const nothing = { createdHubs: [], createdCommodities: 0, retunedCommodities: [] }
    expect(await bootstrapTestHubs(withoutCommodity, T1)).toEqual(nothing)
    expect(await snapshotHubState()).toEqual(before)
    const unlisted = (await marketOf(withoutCommodity)).hubs.find((hub) => hub.id === HUB_ID)
    expect(unlisted?.commodities.map((commodity) => commodity.resource_id)).not.toContain(
      RESOURCE_ID,
    )
    await expect(
      commitTestHubTrade(
        HUB_ID,
        [{ resourceId: RESOURCE_ID, side: 'purchase', quantity: 1 }],
        T1,
        withoutCommodity,
      ),
    ).rejects.toThrow('commodity_not_traded')

    expect(await bootstrapTestHubs(withoutHub, T1)).toEqual(nothing)
    expect(await snapshotHubState()).toEqual(before)
    expect((await marketOf(withoutHub)).hubs.map((hub) => hub.id)).not.toContain(HUB_ID)

    expect(await bootstrapTestHubs(testHubsConfig, T1)).toEqual(nothing)
    expect(await snapshotHubState()).toEqual(before)
    const listedAgain = (await marketOf(testHubsConfig)).hubs
      .find((hub) => hub.id === HUB_ID)
      ?.commodities.find((commodity) => commodity.resource_id === RESOURCE_ID)
    expect(listedAgain).toMatchObject({
      stock_units: sale.stockAfter,
      spot_price_credits: sale.spotPriceAfter,
    })
  })

  it('creates each row once and writes one retune row when two runs happen at once', async () => {
    await clearTestDatabase()

    const created = await Promise.all([bootstrapTestHubs(), bootstrapTestHubs()])

    const configured = testHubsConfig.hubs.flatMap((hub) => hub.commodities)
    expect(created.flatMap((report) => report.createdHubs).sort()).toEqual(
      testHubsConfig.hubs.map((hub) => hub.id).sort(),
    )
    expect(created[0].createdCommodities + created[1].createdCommodities).toBe(configured.length)
    const state = await snapshotHubState()
    expect(state.commodities).toHaveLength(configured.length)
    expect(state.accounts).toHaveLength(testHubsConfig.hubs.length)

    const retunedConfig = hubsConfigWith(HUB_ID, RESOURCE_ID, { spread: 0.2 })
    const retuned = await Promise.all([
      bootstrapTestHubs(retunedConfig, T1),
      bootstrapTestHubs(retunedConfig, T1),
    ])

    expect(retuned.flatMap((report) => report.retunedCommodities)).toHaveLength(1)
    expect((await snapshotHubState()).trades).toHaveLength(1)
  })

  it('stores hub_buys false as a retune, and the market then shows that the hub buys none of it', async () => {
    await clearTestDatabase()
    await bootstrapTestHubs()
    const sellOnly = hubsConfigWith(HUB_ID, RESOURCE_ID, { hub_buys: false })

    const report = await bootstrapTestHubs(sellOnly, T1)

    expect(report.retunedCommodities).toHaveLength(1)
    expect((await storedCommodity(HUB_ID, RESOURCE_ID)).hubBuys).toBe(false)
    const market = await getHubMarketForPlayer(
      {
        db,
        catalog: testGameCatalog,
        tradeDock: testGameConfig.tradeDock,
        clock: createTestClock(T1),
      },
      '00000000-0000-4000-8000-000000000000',
    )
    const water = market.hubs
      .find((hub) => hub.id === HUB_ID)
      ?.commodities.find((commodity) => commodity.resource_id === RESOURCE_ID)
    expect(water).toMatchObject({ hub_buys: false, max_sale_units: 0, bid_price_credits: null })
    await expect(
      commitTestHubTrade(HUB_ID, [{ resourceId: RESOURCE_ID, side: 'sale', quantity: 1 }], T1),
    ).rejects.toThrow('commodity_not_traded')
    await expect(
      commitTestHubTrade(HUB_ID, [{ resourceId: RESOURCE_ID, side: 'purchase', quantity: 1 }], T1),
    ).resolves.toHaveLength(1)
  })
})
