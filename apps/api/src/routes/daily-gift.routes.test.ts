import type {
  DailyGift,
  JournalEventsResponse,
  ShopResponse,
  StationSnapshotResponse,
  WalletEntriesResponse,
  WalletResponse,
} from '@beltwork/contracts'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { finishConstruction, get, startBuyer, type Buyer } from '../test/buyerFixtures.js'
import { expectLedgerConsistent } from '../test/invariants.js'
import { testGameCatalog } from '../test/testGameConfig.js'

const runDbTests = process.env.RUN_DB_TESTS === '1'

const GIFT = testGameCatalog.config.shop.daily_gift
const DAY_MS = 86_400_000

function claim(player: Buyer) {
  return player.app.inject({
    method: 'POST',
    url: '/v1/shop/gift/claim',
    headers: { cookie: player.cookie },
  })
}

async function claimGift(player: Buyer): Promise<DailyGift> {
  const response = await claim(player)
  expect(response.statusCode, response.body).toBe(200)
  return response.json<DailyGift>()
}

async function readAssets(player: Buyer) {
  const station = await get<StationSnapshotResponse>(player, '/v1/station')
  const wallet = await get<WalletResponse>(player, '/v1/wallet')
  return {
    credits: wallet.balance_credits,
    inventory: new Map(station.inventory.map((line) => [line.resource_key, line.amount])),
  }
}

/** The first draw decides between credits and a resource, the others are the lowest. */
function drawKind(kind: 'credits' | 'resource') {
  vi.spyOn(Math, 'random')
    .mockReturnValue(0)
    .mockReturnValueOnce(kind === 'credits' ? 0 : 0.9999)
}

describe.runIf(runDbTests)('the daily gift', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('is locked until the player has built a refinery', async () => {
    const player = await startBuyer()
    expect((await get<ShopResponse>(player, '/v1/shop')).daily_gift).toBeNull()
    const refused = await claim(player)
    expect(refused.statusCode).toBe(409)
    expect(refused.json()).toEqual({ error: 'daily_gift_locked' })

    await finishConstruction(player, 'refinery')
    expect((await get<ShopResponse>(player, '/v1/shop')).daily_gift).not.toBeNull()
    expect((await claimGift(player)).received).not.toBeNull()
  })

  it('gives credits once until the reset, also to a guest and while nothing is sold', async () => {
    const player = await startBuyer({
      isGuest: true,
      hasTradeDock: false,
      hasRefinery: true,
      shopEnabled: false,
    })
    const before = await readAssets(player)
    const waiting = (await get<ShopResponse>(player, '/v1/shop')).daily_gift
    expect(waiting).toMatchObject({
      received: null,
      is_first: true,
      min_value_credits: GIFT.min_value_credits,
    })

    drawKind('credits')
    const taken = await claimGift(player)
    const received = { credits: GIFT.min_value_credits, resources: [] }
    expect(taken).toEqual({ ...waiting, is_first: false, received })
    expect(await claimGift(player)).toEqual(taken)
    expect((await get<ShopResponse>(player, '/v1/shop')).daily_gift).toEqual(taken)

    const after = await readAssets(player)
    expect(after.credits).toBe(before.credits + received.credits)
    const { entries } = await get<WalletEntriesResponse>(player, '/v1/wallet/entries')
    expect(entries.filter((entry) => entry.kind === 'daily_gift')).toHaveLength(1)
    const { events } = await get<JournalEventsResponse>(
      player,
      '/v1/journal/events?event_type=shop.gift.received.v1',
    )
    expect(events).toMatchObject([{ description: 'Daily gift received: 1,000 credits.' }])
    await expectLedgerConsistent()
  })

  it('gives a raw material and no credits', async () => {
    const player = await startBuyer({ hasRefinery: true })
    const before = await readAssets(player)

    drawKind('resource')
    const { received } = await claimGift(player)
    const resourceKey = GIFT.resource_keys[0]
    expect(received).toEqual({
      credits: 0,
      resources: [{ resource_key: resourceKey, amount: 10 }],
    })
    const after = await readAssets(player)
    expect(after.credits).toBe(before.credits)
    expect(after.inventory.get(resourceKey)).toBe((before.inventory.get(resourceKey) ?? 0) + 10)
  })

  it('gives one gift to two calls at the same time', async () => {
    const player = await startBuyer({ hasRefinery: true })
    const [first, second] = await Promise.all([claimGift(player), claimGift(player)])
    expect(first).toEqual(second)
    const { events } = await get<JournalEventsResponse>(
      player,
      '/v1/journal/events?event_type=shop.gift.received.v1',
    )
    expect(events).toHaveLength(1)
  })

  it('has a new gift for everyone from the reset hour on, not a day after the last one', async () => {
    const player = await startBuyer({ hasRefinery: true })
    const taken = await claimGift(player)
    const resetsAt = Date.parse(taken.resets_at)
    expect(new Date(resetsAt).getUTCHours()).toBe(GIFT.reset_hour_utc)

    player.clock.advance(resetsAt - player.clock.now().getTime() - 1)
    expect(await claimGift(player)).toEqual(taken)
    player.clock.advance(1)
    const next = (await get<ShopResponse>(player, '/v1/shop')).daily_gift
    expect(next).toMatchObject({
      received: null,
      is_first: false,
      resets_at: new Date(resetsAt + DAY_MS).toISOString(),
    })
    expect((await claimGift(player)).received).not.toBeNull()
  })

  it('needs a session', async () => {
    const player = await startBuyer({ hasRefinery: true })
    const response = await player.app.inject({ method: 'POST', url: '/v1/shop/gift/claim' })
    expect(response.statusCode).toBe(401)
  })
})
