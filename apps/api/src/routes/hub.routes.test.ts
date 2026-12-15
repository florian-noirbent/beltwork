import type { HubsResponse, StationSnapshotResponse } from '@beltwork/contracts'
import { hubsResponseSchema } from '@beltwork/contracts'
import { distanceUnits } from '@beltwork/domain'
import { describe, expect, it } from 'vitest'
import {
  bootstrapTestHubs,
  commitTestHubTrade,
  hubsConfigWith,
  testHubsConfig,
} from '../test/hubFixtures.js'
import { getSessionCookiePair } from '../test/sessionCookie.js'
import { createTestClock } from '../test/testClock.js'
import { clearTestDatabase } from '../test/testDatabase.js'
import { buildTestServer } from '../test/testServer.js'

const runDbTests = process.env.RUN_DB_TESTS === '1'
const HUB_ID = 'ares_depot'
const RESOURCE_ID = 'water'
const HOUR_MS = 3_600_000

/** A server on a test clock, with one guest player and their station. */
async function startPlayer() {
  const clock = createTestClock()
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

  return { app, clock, station: { x, y }, listHubs }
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
            spot_price_credits: commodity.base_price,
            max_sale_units: commodity.max_stock - commodity.target_stock,
            max_purchase_units: commodity.target_stock,
          })
        }
      }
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
      expect(dayLater).toEqual(rightAfter)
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
})
