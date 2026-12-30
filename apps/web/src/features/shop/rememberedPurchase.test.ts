import { afterEach, describe, expect, it, vi } from 'vitest'
import { stubShopApi } from '../../test/fixtures/shopHarness'
import { buildShopDeal, buildShopResponse, buildShopVip } from '../../test/fixtures/shopResponses'
import { markPurchasePaid, rememberPurchase, takeDeliveredPurchases } from './rememberedPurchase'

const deal = { kind: 'deal', deal: buildShopDeal() } as const
const vip = { kind: 'vip', vip: buildShopVip() } as const
const withoutDeals = buildShopResponse()

afterEach(() => {
  vi.restoreAllMocks()
  localStorage.clear()
})

describe('takeDeliveredPurchases', () => {
  it('gives each paid product once, to its own player', async () => {
    markPurchasePaid('player-1', deal)
    rememberPurchase('player-1', vip)

    expect(await takeDeliveredPurchases('player-2', withoutDeals)).toEqual([])
    expect(
      await takeDeliveredPurchases('player-1', buildShopResponse({ deals: [deal.deal] })),
    ).toEqual([])
    expect(await takeDeliveredPurchases('player-1', withoutDeals)).toEqual([deal])
    expect(await takeDeliveredPurchases('player-1', withoutDeals)).toEqual([])

    const active = buildShopResponse({ vip: buildShopVip({ status: 'active' }) })
    expect(await takeDeliveredPurchases('player-1', active)).toEqual([vip])
  })

  it('asks the journal about a deal that was not paid on this page', async () => {
    const { state } = stubShopApi()
    rememberPurchase('player-1', deal)
    expect(await takeDeliveredPurchases('player-1', withoutDeals)).toEqual([])

    state.receivedPurchases = [deal.deal.name]
    expect(await takeDeliveredPurchases('player-1', withoutDeals)).toEqual([deal])
  })

  it('does without a storage, and with one it cannot read', async () => {
    localStorage.setItem('beltwork.purchases.player-1', '{"product"')
    expect(await takeDeliveredPurchases('player-1', withoutDeals)).toEqual([])

    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked')
    })
    markPurchasePaid('player-1', deal)
    expect(await takeDeliveredPurchases('player-1', withoutDeals)).toEqual([deal])
    expect(await takeDeliveredPurchases('player-1', withoutDeals)).toEqual([])
  })
})
