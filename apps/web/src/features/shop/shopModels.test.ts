import { describe, expect, it } from 'vitest'
import {
  buildDailyGift,
  buildShopDeal,
  buildShopResponse,
  buildShopVip,
} from '../../test/fixtures/shopResponses'
import { formatPrice, isDelivered, isSameProduct, isStoreShown } from './shopModels'

const deal = { kind: 'deal', deal: buildShopDeal() } as const
const vip = { kind: 'vip', vip: buildShopVip() } as const

describe('formatPrice', () => {
  it('writes the smallest unit of the currency as an amount', () => {
    expect(formatPrice(300, 'usd')).toBe('$3.00')
    expect(formatPrice(300, 'jpy')).toBe('¥300')
  })
})

describe('isStoreShown', () => {
  it('shows an open store, and a closed one to a player who has a subscription or a daily gift', () => {
    expect(isStoreShown(null)).toBe(false)
    expect(isStoreShown(buildShopResponse({ enabled: false, vip: null }))).toBe(false)
    expect(isStoreShown(buildShopResponse({ enabled: true, vip: null }))).toBe(true)
    expect(isStoreShown(buildShopResponse({ enabled: false }))).toBe(true)
    expect(
      isStoreShown(buildShopResponse({ enabled: false, vip: null, daily_gift: buildDailyGift() })),
    ).toBe(true)
  })
})

describe('isDelivered', () => {
  it('sees a deal that left the store and a VIP that started', () => {
    expect(isDelivered(deal, buildShopResponse({ deals: [deal.deal] }))).toBe(false)
    expect(isDelivered(deal, buildShopResponse())).toBe(true)
    expect(isDelivered(vip, buildShopResponse())).toBe(false)
    expect(isDelivered(vip, buildShopResponse({ vip: buildShopVip({ status: 'active' }) }))).toBe(
      true,
    )
  })
})

describe('isSameProduct', () => {
  it('compares deals by id', () => {
    expect(isSameProduct(deal, { kind: 'deal', deal: buildShopDeal({ ends_at: null }) })).toBe(true)
    expect(isSameProduct(deal, { kind: 'deal', deal: buildShopDeal({ id: 'other' }) })).toBe(false)
    expect(isSameProduct(vip, vip)).toBe(true)
    expect(isSameProduct(deal, vip)).toBe(false)
  })
})
