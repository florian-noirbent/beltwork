import type {
  HubsResponse,
  JournalEventsResponse,
  ShopCheckoutResponse,
  ShopResponse,
  ShopVip,
  StationSnapshotResponse,
  TradeQuoteResponse,
  WalletResponse,
} from '@beltwork/contracts'
import { eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import type { SubscriptionState } from '../application/ports/payments.js'
import { db } from '../db/client.js'
import { miningOperations, players, stations, vipSubscriptions } from '../db/schema.js'
import { startMiningOperationForPlayer } from '../services/mining.service.js'
import { get, readPurchases, sendEvent, startBuyer, type Buyer } from '../test/buyerFixtures.js'
import { FakeEmail } from '../test/fakeEmail.js'
import { bootstrapTestHubs } from '../test/hubFixtures.js'
import { insertMiningAsteroid, recordScan } from '../test/miningFixtures.js'
import {
  buildLaunchSupport,
  insertBuilding,
  setStationInventory,
  TEST_UPGRADE_FUNDS,
} from '../test/stationFixtures.js'
import { testGameCatalog } from '../test/testGameConfig.js'

import { committed, commitTrade, quoteTrade, sale } from '../test/tradeRequests.js'

const runDbTests = process.env.RUN_DB_TESTS === '1'

const VIP = testGameCatalog.config.shop.vip
const HOUR_MS = 60 * 60_000
/** Shorter than a session, so the buyer stays signed in. */
const PERIOD_MS = 20 * 24 * HOUR_MS
const GRACE_MS = VIP.renewal_grace_hours * HOUR_MS
const SUBSCRIPTION = 'sub_1'

function post(buyer: Buyer, action: 'checkout' | 'cancel') {
  return buyer.app.inject({
    method: 'POST',
    url: `/v1/shop/vip/${action}`,
    headers: { cookie: buyer.cookie },
    payload: action === 'checkout' ? { immediate_delivery: true } : undefined,
  })
}

async function readVip(buyer: Buyer): Promise<ShopVip | null> {
  return (await get<ShopResponse>(buyer, '/v1/shop')).vip
}

async function readVipUntil(buyer: Buyer): Promise<number | null> {
  const [station] = await db
    .select({ vipUntil: stations.vipUntil })
    .from(stations)
    .where(eq(stations.id, buyer.stationId))
  return station.vipUntil?.getTime() ?? null
}

async function readVipJournal(buyer: Buyer): Promise<string[]> {
  await get(buyer, '/v1/station')
  const { events } = await get<JournalEventsResponse>(
    buyer,
    '/v1/journal/events?event_type=station.vip.started.v1,station.vip.ended.v1',
  )
  return events.map((event) => event.event_type).reverse()
}

/** Sets what the provider says of the subscription from now on. */
function setSubscription(buyer: Buyer, changes: Partial<SubscriptionState>): void {
  const { subscriptions } = buyer.payments
  const id = changes.subscriptionId ?? SUBSCRIPTION
  subscriptions.set(id, {
    subscriptionId: id,
    purchaseId: null,
    customerId: 'cus_1',
    status: 'active',
    paidUntil: null,
    paymentId: null,
    ...subscriptions.get(id),
    ...changes,
  })
}

function sendSubscriptionEvent(buyer: Buyer, subscriptionId = SUBSCRIPTION) {
  return sendEvent(buyer, { kind: 'subscription', subscriptionId })
}

/** The player pays in the form. No event is sent yet. */
async function payCheckout(buyer: Buyer, subscriptionId = SUBSCRIPTION) {
  const response = await post(buyer, 'checkout')
  expect(response.statusCode, response.body).toBe(200)
  const purchase = (await readPurchases()).at(-1)!
  const paidUntil = new Date(buyer.clock.now().getTime() + PERIOD_MS)
  setSubscription(buyer, {
    subscriptionId,
    purchaseId: purchase.id,
    paidUntil,
    paymentId: `pi_${subscriptionId}`,
  })
  const checkout = {
    checkoutSessionId: purchase.checkoutSessionId!,
    status: 'paid',
    paymentId: null,
    subscriptionId,
  } as const
  buyer.payments.checkouts.set(checkout.checkoutSessionId, checkout)
  return { checkout, paidUntil }
}

async function startVip(): Promise<{ buyer: Buyer; paidUntil: Date }> {
  const buyer = await startBuyer()
  const { checkout, paidUntil } = await payCheckout(buyer)
  expect((await sendEvent(buyer, { kind: 'checkout', ...checkout })).statusCode).toBe(200)
  return { buyer, paidUntil }
}

describe.runIf(runDbTests)('the VIP subscription', () => {
  it('opens one monthly checkout at the price of the config, however often it is asked', async () => {
    const buyer = await startBuyer({ hasTradeDock: false })
    expect(await readVip(buyer)).toEqual({
      store_product_id: VIP.store_product_id,
      store: null,
      name: VIP.name,
      perks: VIP.perks,
      price_cents: VIP.price_cents,
      currency: VIP.currency,
      status: 'none',
      paid_until: null,
    })

    const responses = await Promise.all([post(buyer, 'checkout'), post(buyer, 'checkout')])

    const secrets = responses.map((response) => response.json<ShopCheckoutResponse>().client_secret)
    expect(new Set(secrets).size).toBe(1)
    expect(await readPurchases()).toHaveLength(1)
    expect(buyer.payments.orders[0]).toMatchObject({
      productId: VIP.id,
      billing: 'monthly',
      amountCents: VIP.price_cents,
    })
    expect(await readVipUntil(buyer)).toBeNull()
  })

  it('refuses a guest, and everyone while the store is off', async () => {
    const guest = await startBuyer({ isGuest: true })
    expect((await post(guest, 'checkout')).json()).toEqual({ error: 'account_required' })

    const buyer = await startBuyer({ shopEnabled: false })
    expect(await readVip(buyer)).toBeNull()
    expect((await post(buyer, 'checkout')).json()).toEqual({ error: 'deal_not_available' })
    expect((await post(buyer, 'cancel')).json()).toEqual({ error: 'vip_not_active' })
  })

  it('starts VIP once when the payment is confirmed, and gives nothing else', async () => {
    const buyer = await startBuyer()
    const { balance_credits: credits } = await get<WalletResponse>(buyer, '/v1/wallet')
    const { checkout, paidUntil } = await payCheckout(buyer)

    const answers = await Promise.all([
      sendEvent(buyer, { kind: 'checkout', ...checkout }),
      sendSubscriptionEvent(buyer),
      sendEvent(buyer, { kind: 'checkout', ...checkout }),
      sendSubscriptionEvent(buyer),
    ])

    expect(answers.map((answer) => answer.statusCode)).toEqual([200, 200, 200, 200])
    expect(await readVipUntil(buyer)).toBe(paidUntil.getTime() + GRACE_MS)
    expect(await readVip(buyer)).toMatchObject({
      status: 'active',
      paid_until: paidUntil.toISOString(),
    })
    expect(await readPurchases()).toMatchObject([{ status: 'paid' }])
    expect(await db.select().from(vipSubscriptions)).toHaveLength(1)
    expect(await readVipJournal(buyer)).toEqual(['station.vip.started.v1'])
    expect((await get<WalletResponse>(buyer, '/v1/wallet')).balance_credits).toBe(credits)
    expect((await post(buyer, 'checkout')).json()).toEqual({ error: 'vip_already_active' })
  })

  it('confirms the subscription and the right to withdraw by email', async () => {
    const buyer = await startBuyer()
    const email = new FakeEmail()
    buyer.services.email = email

    const { checkout } = await payCheckout(buyer)
    await sendEvent(buyer, { kind: 'checkout', ...checkout })

    expect(email.sent).toHaveLength(1)
    expect(email.sent[0].text).toContain('per month')
    expect(email.sent[0].text).toContain('you can withdraw within 14 days')
    expect(email.sent[0].text).not.toContain('lose your right')
  })

  it('starts from a subscription event alone, when the one of the checkout is late', async () => {
    const buyer = await startBuyer()
    const { paidUntil } = await payCheckout(buyer)

    await sendSubscriptionEvent(buyer)

    expect(await readVipUntil(buyer)).toBe(paidUntil.getTime() + GRACE_MS)
  })

  it('finds a payment whose events were all lost instead of selling twice', async () => {
    const buyer = await startBuyer()
    const { paidUntil } = await payCheckout(buyer)
    buyer.clock.advance(HOUR_MS)

    expect((await post(buyer, 'checkout')).json()).toEqual({ error: 'vip_already_active' })

    expect(await readVipUntil(buyer)).toBe(paidUntil.getTime() + GRACE_MS)
    expect(await readPurchases()).toMatchObject([{ status: 'paid' }])
  })

  it('goes on through a renewal, which is charged after the period ends', async () => {
    const { buyer, paidUntil } = await startVip()
    buyer.clock.advance(PERIOD_MS + HOUR_MS)
    await sendSubscriptionEvent(buyer)
    expect(await readVipUntil(buyer)).toBeGreaterThan(buyer.clock.now().getTime())

    const renewedUntil = new Date(paidUntil.getTime() + PERIOD_MS)
    setSubscription(buyer, { paidUntil: renewedUntil })
    await sendSubscriptionEvent(buyer)

    expect(await readVipUntil(buyer)).toBe(renewedUntil.getTime() + GRACE_MS)
    expect(await readVipJournal(buyer)).toEqual(['station.vip.started.v1'])
  })

  it('gives no time for a failed renewal, and replaces the subscription by a new one', async () => {
    const { buyer, paidUntil } = await startVip()
    buyer.clock.advance(PERIOD_MS + HOUR_MS)
    setSubscription(buyer, { status: 'past_due' })
    await sendSubscriptionEvent(buyer)

    expect(await readVipUntil(buyer)).toBe(paidUntil.getTime())
    expect(await readVip(buyer)).toMatchObject({
      status: 'payment_failed',
      paid_until: paidUntil.toISOString(),
    })
    expect(await readVipJournal(buyer)).toEqual(['station.vip.started.v1', 'station.vip.ended.v1'])

    const { checkout } = await payCheckout(buyer, 'sub_2')
    expect(buyer.payments.subscriptions.get(SUBSCRIPTION)?.status).toBe('ended')
    await sendEvent(buyer, { kind: 'checkout', ...checkout })
    expect(await readVip(buyer)).toMatchObject({ status: 'active' })
    expect(await readVipUntil(buyer)).toBeGreaterThan(buyer.clock.now().getTime())
  })

  it('finds a renewal that was paid meanwhile instead of selling a second subscription', async () => {
    const { buyer, paidUntil } = await startVip()
    buyer.clock.advance(PERIOD_MS + GRACE_MS)
    setSubscription(buyer, { paidUntil: new Date(paidUntil.getTime() + PERIOD_MS) })

    expect((await post(buyer, 'checkout')).json()).toEqual({ error: 'vip_already_active' })
    expect(buyer.payments.subscriptions.get(SUBSCRIPTION)?.status).toBe('active')
  })

  it('keeps the paid time after a cancel, also with the store off, and ends on time', async () => {
    const { buyer, paidUntil } = await startVip()
    buyer.services.env = { ...buyer.services.env, SHOP_ENABLED: false }
    expect(await readVip(buyer)).toMatchObject({ status: 'active' })

    const cancelled = await post(buyer, 'cancel')
    expect(cancelled.statusCode).toBe(200)
    expect(cancelled.json()).toMatchObject({
      status: 'cancelled',
      paid_until: paidUntil.toISOString(),
    })
    expect((await post(buyer, 'cancel')).json()).toMatchObject({ status: 'cancelled' })
    expect(buyer.payments.subscriptions.get(SUBSCRIPTION)?.status).toBe('cancelled')
    expect(await readVipUntil(buyer)).toBe(paidUntil.getTime())
    expect(await readVip(buyer)).toMatchObject({ status: 'cancelled' })

    buyer.clock.advance(PERIOD_MS)
    expect(await readVip(buyer)).toBeNull()
    expect(await readVipJournal(buyer)).toEqual(['station.vip.started.v1', 'station.vip.ended.v1'])
  })

  it('ends at once when it is cancelled without paid time left', async () => {
    const { buyer } = await startVip()
    buyer.clock.advance(PERIOD_MS + HOUR_MS)

    expect((await post(buyer, 'cancel')).json()).toMatchObject({ status: 'none', paid_until: null })
    expect(buyer.payments.subscriptions.get(SUBSCRIPTION)?.status).toBe('ended')
    expect((await post(buyer, 'cancel')).statusCode).toBe(409)
  })

  it('ends VIP and the subscription at once when the period is refunded', async () => {
    const { buyer } = await startVip()
    buyer.clock.advance(HOUR_MS)
    setSubscription(buyer, { paidUntil: null })

    await sendEvent(buyer, { kind: 'refund', paymentId: `pi_${SUBSCRIPTION}` })

    expect(buyer.payments.subscriptions.get(SUBSCRIPTION)?.status).toBe('ended')
    expect(await readVipUntil(buyer)).toBeNull()
    expect(await readVip(buyer)).toMatchObject({ status: 'none', paid_until: null })
    expect(await readVipJournal(buyer)).toEqual(['station.vip.started.v1', 'station.vip.ended.v1'])
    expect((await post(buyer, 'checkout')).statusCode).toBe(200)
  })

  it('ends a refunded subscription also when the refund is known before its payment', async () => {
    const buyer = await startBuyer()
    const { checkout } = await payCheckout(buyer)
    setSubscription(buyer, { paidUntil: null })

    await sendEvent(buyer, { kind: 'refund', paymentId: `pi_${SUBSCRIPTION}` })
    await sendEvent(buyer, { kind: 'checkout', ...checkout })

    expect(buyer.payments.subscriptions.get(SUBSCRIPTION)?.status).toBe('ended')
    expect(await readVipUntil(buyer)).toBeNull()
  })

  it('keeps a subscription whose first payment is still due', async () => {
    const buyer = await startBuyer()
    await payCheckout(buyer)
    setSubscription(buyer, { status: 'past_due', paidUntil: null, paymentId: null })

    await sendSubscriptionEvent(buyer)

    expect(buyer.payments.subscriptions.get(SUBSCRIPTION)?.status).toBe('past_due')
  })

  it('keeps the subscription when an earlier period is refunded', async () => {
    const { buyer, paidUntil } = await startVip()
    const renewedUntil = new Date(paidUntil.getTime() + PERIOD_MS)
    setSubscription(buyer, { paidUntil: renewedUntil, paymentId: 'pi_renewal' })
    await sendSubscriptionEvent(buyer)

    await sendEvent(buyer, { kind: 'refund', paymentId: `pi_${SUBSCRIPTION}` })

    expect(buyer.payments.subscriptions.get(SUBSCRIPTION)?.status).toBe('active')
    expect(await readVipUntil(buyer)).toBe(renewedUntil.getTime() + GRACE_MS)
  })

  it('drops an answer of the provider that is older than the stored one', async () => {
    const { buyer, paidUntil } = await startVip()
    const { payments } = buyer
    const readNow = payments.readSubscription.bind(payments)
    payments.readSubscription = async (id) => {
      const old = await readNow(id)
      payments.readSubscription = readNow
      setSubscription(buyer, { paidUntil: new Date(paidUntil.getTime() + PERIOD_MS) })
      await sendSubscriptionEvent(buyer)
      return old
    }

    await sendSubscriptionEvent(buyer)

    expect(await readVipUntil(buyer)).toBe(paidUntil.getTime() + PERIOD_MS + GRACE_MS)
  })

  it('answers payments_unavailable while the provider is down, so that an event is sent again', async () => {
    const { buyer } = await startVip()
    buyer.payments.isDown = true
    expect((await post(buyer, 'cancel')).statusCode).toBe(503)
    expect((await sendSubscriptionEvent(buyer)).statusCode).toBe(503)
    expect(await readVip(buyer)).toMatchObject({ status: 'active' })
  })

  it('stops the charges of a deleted player, and keeps the record', async () => {
    const { buyer } = await startVip()
    await db.delete(players).where(eq(players.id, buyer.playerId))

    expect((await sendSubscriptionEvent(buyer)).statusCode).toBe(200)

    expect(buyer.payments.subscriptions.get(SUBSCRIPTION)?.status).toBe('ended')
    expect(await db.select().from(vipSubscriptions)).toMatchObject([
      { playerId: null, status: 'ended' },
    ])
  })

  it('ignores a subscription of another product', async () => {
    const buyer = await startBuyer()
    setSubscription(buyer, { subscriptionId: 'sub_other' })
    expect((await sendSubscriptionEvent(buyer, 'sub_other')).statusCode).toBe(200)
    expect(await db.select().from(vipSubscriptions)).toEqual([])
  })
})

const HUB_ID = 'ares_depot'

describe.runIf(runDbTests)('the speeds of VIP', () => {
  it('shortens the quoted times and what starts, which keeps its times after VIP', async () => {
    const buyer = await startBuyer()
    await bootstrapTestHubs()
    await insertBuilding(buyer.stationId, 'mining_docks', 1)
    await buildLaunchSupport(buyer.app, buyer.cookie)
    await insertBuilding(buyer.stationId, 'trade_dock', 4)
    const lines = [sale('metals', 10)]

    const readTimes = async () => {
      const station = await get<StationSnapshotResponse>(buyer, '/v1/station')
      const { hubs } = await get<HubsResponse>(buyer, '/v1/hubs')
      const quote = (await quoteTrade(buyer, buyer, HUB_ID, lines)).json<TradeQuoteResponse>()
      return {
        rigSpeed: station.mining_rig!.move_speed_units_per_min,
        miningRate: station.docks_mining_rate_units_per_min,
        hubLegMs: hubs.find((hub) => hub.id === HUB_ID)!.leg_duration_ms!,
        quotedLegMs: quote.leg_duration_ms,
        storage: station.buildings.find((building) => building.building_type === 'storage')!,
        buildSeconds: station.buildable_buildings[0].duration_sec,
      }
    }
    const before = await readTimes()
    const { checkout } = await payCheckout(buyer)
    await sendEvent(buyer, { kind: 'checkout', ...checkout })
    const during = await readTimes()

    expect(during.rigSpeed).toBe(before.rigSpeed * VIP.ship_speed_multiplier)
    expect(during.miningRate).toBe(before.miningRate)
    expect(during.hubLegMs).toBeLessThan(before.hubLegMs)
    expect(during.quotedLegMs).toBe(during.hubLegMs)
    const upgradeSeconds = during.storage.next_level!.duration_sec
    expect(upgradeSeconds).toBe(
      Math.ceil(before.storage.next_level!.duration_sec / VIP.build_speed_multiplier),
    )
    expect(during.buildSeconds).toBe(Math.ceil(before.buildSeconds / VIP.build_speed_multiplier))

    const [position] = await db
      .select({ x: stations.x, y: stations.y })
      .from(stations)
      .where(eq(stations.id, buyer.stationId))
    const flightMinutes = 5
    const asteroidId = await insertMiningAsteroid(
      position.x + during.rigSpeed * flightMinutes,
      position.y,
    )
    await recordScan(buyer.stationId, asteroidId)
    const launched = await startMiningOperationForPlayer(buyer.services, buyer.playerId, {
      asteroidId,
    })
    const [operation] = launched.active_mining_operations
    await setStationInventory(buyer.stationId, TEST_UPGRADE_FUNDS)
    const { trip } = await committed(commitTrade(buyer, buyer, HUB_ID, lines))
    const upgrade = await buyer.app.inject({
      method: 'PATCH',
      url: `/v1/station/buildings/${during.storage.id}`,
      headers: { cookie: buyer.cookie },
      payload: { action: 'upgrade' },
    })
    expect(upgrade.statusCode, upgrade.body).toBe(200)

    buyer.clock.advance(1000)
    setSubscription(buyer, { paidUntil: null })
    await sendSubscriptionEvent(buyer)

    const after = await readTimes()
    expect(after.rigSpeed).toBe(before.rigSpeed)
    expect(after.quotedLegMs).toBe(before.quotedLegMs)
    expect(Math.round(operation.travel_ms / 60_000)).toBe(flightMinutes)
    expect(millisecondsBetween(trip.launched_at, trip.arrive_at)).toBe(during.quotedLegMs)
    expect(
      millisecondsBetween(after.storage.upgrade_started_at!, after.storage.upgrade_finish_at!),
    ).toBe(upgradeSeconds * 1000)

    // The way back takes as long as the way out, and the client draws it from the asteroid.
    await db.update(miningOperations).set({ quantityTarget: 0, quantity: 0 })
    buyer.clock.advance(operation.travel_ms)
    const { active_mining_operations: operations } = await get<StationSnapshotResponse>(
      buyer,
      '/v1/station',
    )
    expect(operations).toMatchObject([
      { status: 'returning', travel_ms: operation.travel_ms, return_origin_progress: 1 },
    ])
  })
})

function millisecondsBetween(start: string, end: string): number {
  return Date.parse(end) - Date.parse(start)
}
