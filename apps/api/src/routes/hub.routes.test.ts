import type {
  HubPriceHistoryResponse,
  HubsResponse,
  StationSnapshotResponse,
} from '@beltwork/contracts'
import { hubPriceHistoryResponseSchema, hubsResponseSchema } from '@beltwork/contracts'
import {
  distanceUnits,
  spotPrice,
  tradeDockLevelStats,
  tradeTripLegMs,
  type TradeLine,
} from '@beltwork/domain'
import { resolveHubCommodityPricing } from '@beltwork/game-config'
import { hubParametersFromConfig } from '../application/hub/hub-commodities.js'
import { describe, expect, it } from 'vitest'
import {
  bootstrapTestHubs,
  commitTestHubTrade,
  hubsConfigWith,
  testHubsConfig,
} from '../test/hubFixtures.js'
import { getSessionCookiePair } from '../test/sessionCookie.js'
import { testGameConfig } from '../test/testGameConfig.js'
import { joinTrader } from '../test/tradeTripFixtures.js'
import { createTestClock } from '../test/testClock.js'
import { clearTestDatabase } from '../test/testDatabase.js'
import { buildTestServer } from '../test/testServer.js'

const runDbTests = process.env.RUN_DB_TESTS === '1'
const HUB_ID = 'ares_depot'
const RESOURCE_ID = 'water'
const HOUR_MS = 3_600_000

/** A server on a test clock, with one guest player and their station. */
async function startPlayer(start?: Date) {
  const clock = createTestClock(start)
  const app = buildTestServer({ checkReadiness: async () => {}, clock })
  const started = await app.inject({ method: 'POST', url: '/v1/session/start-now' })
  const cookie = getSessionCookiePair(started.headers['set-cookie'])
  const station = await app.inject({ method: 'GET', url: '/v1/station', headers: { cookie } })
  const { x, y } = station.json<StationSnapshotResponse>()

  async function listHubs(): Promise<HubsResponse> {
    const response = await app.inject({ method: 'GET', url: '/v1/hubs', headers: { cookie } })
    expect(response.statusCode).toBe(200)
    return hubsResponseSchema.parse(response.json())
  }

  async function getHistory(
    hubId: string,
    resourceId: string,
    range?: string,
  ): Promise<HubPriceHistoryResponse> {
    const response = await app.inject({
      method: 'GET',
      url: `/v1/hubs/${hubId}/commodities/${resourceId}/history`,
      query: range === undefined ? {} : { range },
      headers: { cookie },
    })
    expect(response.statusCode).toBe(200)
    return hubPriceHistoryResponseSchema.parse(response.json())
  }

  return { app, clock, cookie, station: { x, y }, listHubs, getHistory }
}

/** The response with the market statistics, which move as trades leave the 24-hour window, zeroed. */
function withoutMarketStats(response: HubsResponse): HubsResponse {
  return {
    ...response,
    hubs: response.hubs.map((hub) => ({
      ...hub,
      commodities: hub.commodities.map((commodity) => ({
        ...commodity,
        spot_price_24h_ago_credits: 0,
        spot_price_change_24h_credits: 0,
        traded_units_24h: 0,
      })),
    })),
  }
}

function commodityOf(response: HubsResponse, hubId: string, resourceId: string) {
  const entry = response.hubs
    .find((hub) => hub.id === hubId)
    ?.commodities.find((commodity) => commodity.resource_id === resourceId)
  if (!entry) {
    throw new Error(`${hubId} shows no ${resourceId}`)
  }
  return entry
}

describe('hub routes', () => {
  it('requires authentication', async () => {
    const app = buildTestServer({ checkReadiness: async () => {} })

    const response = await app.inject({ method: 'GET', url: '/v1/hubs' })

    expect(response.statusCode).toBe(401)
    expect(response.json()).toEqual({ error: 'unauthorized' })
  })

  it.runIf(runDbTests)(
    'lists every hub with its position, its distance from the station and its commodities at target stock',
    async () => {
      await clearTestDatabase()
      await bootstrapTestHubs()
      const { station, listHubs } = await startPlayer()

      const response = await listHubs()

      expect(response.hubs.map((hub) => hub.id)).toEqual(testHubsConfig.hubs.map((hub) => hub.id))
      for (const [index, hub] of testHubsConfig.hubs.entries()) {
        const shown = response.hubs[index]
        expect(shown).toMatchObject({
          name: hub.name,
          operator: hub.operator,
          x: hub.x,
          y: hub.y,
          distance_units: distanceUnits(station, hub),
          leg_duration_ms: tradeTripLegMs(station, hub, testGameConfig.tradeDock.freighter),
        })
        expect(shown.commodities.map((commodity) => commodity.resource_id)).toEqual(
          hub.commodities.map((commodity) => commodity.resource_id),
        )
        for (const [commodityIndex, commodity] of hub.commodities.entries()) {
          expect(shown.commodities[commodityIndex]).toMatchObject({
            hub_buys: true,
            stock_units: commodity.target_stock,
            target_stock_units: commodity.target_stock,
            max_stock_units: commodity.max_stock,
            base_price_credits: commodity.base_price,
            elasticity: commodity.elasticity ?? testHubsConfig.defaults.elasticity,
            spread: commodity.spread ?? testHubsConfig.defaults.spread,
            spot_price_credits: commodity.base_price,
            max_sale_units: commodity.max_stock - commodity.target_stock,
            max_purchase_units: commodity.target_stock,
          })
        }
      }
    },
  )

  it.runIf(runDbTests)(
    'shows no Trade Dock to a guest whose station has none, and its stats to one who built it',
    async () => {
      await clearTestDatabase()
      await bootstrapTestHubs()
      const { listHubs } = await startPlayer()

      expect((await listHubs()).trade_dock).toBeNull()

      const app = buildTestServer({ checkReadiness: async () => {} })
      const trader = await joinTrader(app, { tradeDockLevel: 3 })
      const response = await app.inject({
        method: 'GET',
        url: '/v1/hubs',
        headers: { cookie: trader.cookie },
      })
      const stats = tradeDockLevelStats(testGameConfig.tradeDock, 3)
      expect(hubsResponseSchema.parse(response.json()).trade_dock).toEqual({
        level: 3,
        commission_rate: stats.commissionRate,
        cargo_units: stats.freighter.cargoUnits,
        max_active_freighters: stats.maxActiveFreighters,
      })
    },
  )

  it.runIf(runDbTests)(
    'shows the same stock and prices hours after a trade as right after it',
    async () => {
      await clearTestDatabase()
      await bootstrapTestHubs()
      const { clock, listHubs } = await startPlayer()
      const [sale] = await commitTestHubTrade(
        HUB_ID,
        [{ resourceId: RESOURCE_ID, side: 'sale', quantity: 2_000 }],
        clock.now(),
      )

      const rightAfter = await listHubs()
      clock.advance(6 * HOUR_MS)
      const hoursLater = await listHubs()
      clock.advance(24 * HOUR_MS)
      const dayLater = await listHubs()

      const water = commodityOf(rightAfter, HUB_ID, RESOURCE_ID)
      expect(water.stock_units).toBe(sale.stockAfter)
      expect(water.spot_price_credits).toBe(sale.spotPriceAfter)
      expect(hoursLater).toEqual(rightAfter)
      expect(withoutMarketStats(dayLater)).toEqual(withoutMarketStats(rightAfter))
      expect(commodityOf(dayLater, HUB_ID, RESOURCE_ID).traded_units_24h).toBe(0)
    },
  )

  it.runIf(runDbTests)(
    'reports that the hub buys nothing when a retune put max_stock below the stock, and a purchase still works',
    async () => {
      await clearTestDatabase()
      await bootstrapTestHubs()
      const { clock, listHubs } = await startPlayer()
      const before = commodityOf(await listHubs(), HUB_ID, RESOURCE_ID)
      const lowered = hubsConfigWith(HUB_ID, RESOURCE_ID, {
        target_stock: Math.floor(before.stock_units / 4),
        max_stock: Math.floor(before.stock_units / 2),
      })
      await bootstrapTestHubs(lowered)

      const retuned = commodityOf(await listHubs(), HUB_ID, RESOURCE_ID)
      expect(retuned).toMatchObject({
        hub_buys: true,
        stock_units: before.stock_units,
        max_stock_units: Math.floor(before.stock_units / 2),
        max_sale_units: 0,
        max_purchase_units: before.stock_units,
      })

      const [purchase] = await commitTestHubTrade(
        HUB_ID,
        [{ resourceId: RESOURCE_ID, side: 'purchase', quantity: 100 }],
        clock.now(),
        lowered,
      )
      expect(purchase.totalCredits).toBeGreaterThan(0)
      const afterPurchase = commodityOf(await listHubs(), HUB_ID, RESOURCE_ID)
      expect(afterPurchase.stock_units).toBe(before.stock_units - 100)
      expect(afterPurchase.spot_price_credits).toBe(purchase.spotPriceAfter)
    },
  )

  describe('price history and market statistics', () => {
    /** The clock time of the tests below, half past an hour. */
    const NOW = new Date('2026-12-16T12:30:00.000Z')
    const hoursBefore = (hours: number) => new Date(NOW.getTime() - hours * HOUR_MS)
    const sell = (quantity: number): TradeLine[] => [
      { resourceId: RESOURCE_ID, side: 'sale', quantity },
    ]
    const buy = (quantity: number): TradeLine[] => [
      { resourceId: RESOURCE_ID, side: 'purchase', quantity },
    ]

    /** Commits lines of water at `occurredAt` and returns the spot price stored with the row. */
    async function trade(lines: readonly TradeLine[], occurredAt: Date): Promise<number> {
      const [line] = await commitTestHubTrade(HUB_ID, lines, occurredAt)
      return line.spotPriceAfter
    }

    /** Hubs seeded three days before `NOW`, and a player whose clock is at `NOW`. */
    async function startMarket() {
      await clearTestDatabase()
      await bootstrapTestHubs(testHubsConfig, hoursBefore(72))
      return startPlayer(NOW)
    }

    it.runIf(runDbTests)(
      'draws a range without a trade as a flat line at the last stored price, or at the base price',
      async () => {
        const { getHistory } = await startMarket()
        const lastPrice = await trade(sell(2_000), hoursBefore(48))

        const water = await getHistory(HUB_ID, RESOURCE_ID)
        const metals = await getHistory(HUB_ID, 'metals', '24h')

        expect(water).toMatchObject({
          hub_id: HUB_ID,
          resource_id: RESOURCE_ID,
          range: '24h',
          from: hoursBefore(24).toISOString(),
          to: NOW.toISOString(),
          bucket_ms: HOUR_MS,
        })
        // The start, the 24 full hours after it, and the end.
        expect(water.points).toHaveLength(26)
        expect(water.points.every((point) => point.source === 'boundary')).toBe(true)
        expect(new Set(water.points.map((point) => point.spot_price_credits))).toEqual(
          new Set([lastPrice]),
        )
        const metalsConfig = testHubsConfig.hubs[0].commodities.find(
          (commodity) => commodity.resource_id === 'metals',
        )
        expect(new Set(metals.points.map((point) => point.spot_price_credits))).toEqual(
          new Set([metalsConfig?.base_price]),
        )
      },
    )

    it.runIf(runDbTests)(
      'gives one point per stored trade and carries the last price to each boundary',
      async () => {
        const { getHistory, listHubs } = await startMarket()
        const opening = await trade(sell(1_000), hoursBefore(30))
        const afterPurchase = await trade(buy(400), hoursBefore(5))
        const afterSale = await trade(sell(700), hoursBefore(1.5))

        const history = await getHistory(HUB_ID, RESOURCE_ID, '24h')

        expect(history.points.filter((point) => point.source !== 'boundary')).toEqual([
          {
            at: hoursBefore(5).toISOString(),
            spot_price_credits: afterPurchase,
            source: 'purchase',
          },
          { at: hoursBefore(1.5).toISOString(), spot_price_credits: afterSale, source: 'sale' },
        ])
        for (const point of history.points.filter((entry) => entry.source === 'boundary')) {
          const time = new Date(point.at).getTime()
          const expected =
            time < hoursBefore(5).getTime()
              ? opening
              : time < hoursBefore(1.5).getTime()
                ? afterPurchase
                : afterSale
          expect(point.spot_price_credits, point.at).toBe(expected)
        }
        expect(history.points.at(-1)?.spot_price_credits).toBe(
          commodityOf(await listHubs(), HUB_ID, RESOURCE_ID).spot_price_credits,
        )
      },
    )

    it.runIf(runDbTests)(
      'keeps the points before a retune when the parameters change, and shows the step',
      async () => {
        const { clock, getHistory, listHubs } = await startMarket()
        await trade(sell(3_000), hoursBefore(50))
        const lastTradePrice = await trade(buy(1_000), hoursBefore(30))
        const before = await getHistory(HUB_ID, RESOURCE_ID, '7d')

        const retunedConfig = hubsConfigWith(HUB_ID, RESOURCE_ID, { base_price: 280 })
        await bootstrapTestHubs(retunedConfig, NOW)
        clock.advance(HOUR_MS)
        const after = await getHistory(HUB_ID, RESOURCE_ID, '7d')

        // The points both ranges hold: after the later start (whose boundary only the later range
        // has) and before the retune.
        const pointsIn = (history: HubPriceHistoryResponse) =>
          history.points.filter((point) => {
            const time = new Date(point.at).getTime()
            return time > new Date(after.from).getTime() && time < NOW.getTime()
          })
        expect(pointsIn(before).length).toBeGreaterThan(2)
        expect(pointsIn(after)).toEqual(pointsIn(before))

        const water = commodityOf(await listHubs(), HUB_ID, RESOURCE_ID)
        const retunedConfigOfWater = retunedConfig.hubs[0].commodities.find(
          (commodity) => commodity.resource_id === RESOURCE_ID,
        )
        if (!retunedConfigOfWater) {
          throw new Error('the config has no water at the hub')
        }
        const retunedSpot = spotPrice(
          hubParametersFromConfig(
            resolveHubCommodityPricing(retunedConfig.defaults, retunedConfigOfWater),
          ),
          water.stock_units,
        )
        expect(water.spot_price_credits).toBe(retunedSpot)
        expect(after.points.filter((point) => point.at === NOW.toISOString())).toEqual([
          { at: NOW.toISOString(), spot_price_credits: lastTradePrice, source: 'retune' },
          { at: NOW.toISOString(), spot_price_credits: retunedSpot, source: 'retune' },
        ])
        expect(after.points.at(-1)).toEqual({
          at: clock.now().toISOString(),
          spot_price_credits: retunedSpot,
          source: 'boundary',
        })
      },
    )

    it.runIf(runDbTests)(
      'shows the 24-hour price change and traded volume in the hub list',
      async () => {
        const { clock, listHubs } = await startMarket()
        await trade(sell(1_000), hoursBefore(30))
        const atWindowStart = await trade(sell(500), hoursBefore(24))
        await trade(buy(300), hoursBefore(2))
        const latest = await trade(sell(200), NOW)

        const water = commodityOf(await listHubs(), HUB_ID, RESOURCE_ID)
        const metals = commodityOf(await listHubs(), HUB_ID, 'metals')

        // The trade at the start of the window sets the opening price and is not counted in it.
        expect(water).toMatchObject({
          spot_price_credits: latest,
          spot_price_24h_ago_credits: atWindowStart,
          spot_price_change_24h_credits: latest - atWindowStart,
          traded_units_24h: 500,
        })
        expect(metals).toMatchObject({
          spot_price_24h_ago_credits: metals.spot_price_credits,
          spot_price_change_24h_credits: 0,
          traded_units_24h: 0,
        })

        clock.advance(24 * HOUR_MS)
        expect(commodityOf(await listHubs(), HUB_ID, RESOURCE_ID)).toMatchObject({
          spot_price_credits: latest,
          spot_price_24h_ago_credits: latest,
          spot_price_change_24h_credits: 0,
          traded_units_24h: 0,
        })
      },
    )

    it('requires authentication', async () => {
      const app = buildTestServer({ checkReadiness: async () => {} })

      const response = await app.inject({
        method: 'GET',
        url: `/v1/hubs/${HUB_ID}/commodities/${RESOURCE_ID}/history`,
      })

      expect(response.statusCode).toBe(401)
      expect(response.json()).toEqual({ error: 'unauthorized' })
    })

    it.runIf(runDbTests)(
      'refuses an unknown range, an unknown hub and a commodity the hub does not trade',
      async () => {
        const { app, cookie } = await startMarket()
        const get = (url: string) => app.inject({ method: 'GET', url, headers: { cookie } })

        const badRange = await get(`/v1/hubs/${HUB_ID}/commodities/${RESOURCE_ID}/history?range=1y`)
        const unknownHub = await get(`/v1/hubs/nowhere/commodities/${RESOURCE_ID}/history`)
        const notTraded = await get(`/v1/hubs/${HUB_ID}/commodities/unobtainium/history`)

        expect(badRange.statusCode).toBe(400)
        expect(badRange.json()).toMatchObject({ error: 'invalid_payload' })
        expect([unknownHub.statusCode, unknownHub.json()]).toEqual([
          404,
          { error: 'hub_not_found' },
        ])
        expect([notTraded.statusCode, notTraded.json()]).toEqual([
          409,
          { error: 'commodity_not_traded' },
        ])
      },
    )
  })
})
