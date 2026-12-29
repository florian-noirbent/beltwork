import { describe, expect, it } from 'vitest'
import { readRealRawConfig, setAt } from '../test-support/fixtures.js'
import { shopConfigSchema } from './shop.js'

function messagesAfter(mutate: (shop: unknown) => void): string[] {
  const { shop } = readRealRawConfig()
  mutate(shop)
  return shopConfigSchema.safeParse(shop).error?.issues.map(({ message }) => message) ?? []
}

describe('shopConfigSchema', () => {
  it('refuses two products with one id, which is the lookup key of their price', () => {
    expect(messagesAfter((shop) => setAt(shop, ['deals', 0, 'id'], 'vip'))).toEqual([
      'duplicate product id "vip" (first defined at index 0)',
    ])
  })

  it('refuses a price that Stripe would not charge, and an empty deal', () => {
    expect(messagesAfter((shop) => setAt(shop, ['vip', 'price_cents'], 49))).toHaveLength(1)
    expect(
      messagesAfter((shop) => setAt(shop, ['deals', 0, 'contents'], { credits: 0, resources: [] })),
    ).toEqual(['must hold credits or resources'])
  })

  it('refuses a daily gift whose value range is upside down', () => {
    expect(messagesAfter((shop) => setAt(shop, ['daily_gift', 'max_value_credits'], 999))).toEqual([
      'must be at least min_value_credits',
    ])
  })

  it.each(['build_speed_multiplier', 'ship_speed_multiplier'])(
    'refuses a %s that slows a VIP station down',
    (key) => {
      expect(messagesAfter((shop) => setAt(shop, ['vip', key], 0.9))).toHaveLength(1)
    },
  )
})
