import {
  apiRoutes,
  shopResponseSchema,
  type DailyGift,
  type ShopDeal,
  type ShopVip,
} from '@beltwork/contracts'
import { fixtureBuilder } from './apiResponses'

const dealSchema = shopResponseSchema.shape.deals.element
const dailyGiftSchema = shopResponseSchema.shape.daily_gift.unwrap()
const vipSchema = shopResponseSchema.shape.vip.unwrap()

/** That the player has not seen yet. */
export const buildShopDeal: (overrides?: Partial<ShopDeal>) => ShopDeal = fixtureBuilder(
  dealSchema,
  {
    id: 'starter_pack',
    store_product_id: 'beltwork_starter_pack',
    name: 'Starter pack',
    description: 'A head start.',
    price_cents: 300,
    currency: 'usd',
    credits: 20_000,
    resources: [{ resource_key: 'water', amount: 200 }],
    ends_at: null,
  },
)

/** That the player can subscribe to. */
export const buildShopVip: (overrides?: Partial<ShopVip>) => ShopVip = fixtureBuilder(vipSchema, {
  store_product_id: 'beltwork_vip_monthly',
  name: 'VIP',
  perks: ['Queue buildings', 'Fly faster'],
  price_cents: 500,
  currency: 'usd',
  status: 'none',
  store: null,
  paid_until: null,
})

/** The first one of the player, which they have not opened yet. */
export const buildDailyGift: (overrides?: Partial<DailyGift>) => DailyGift = fixtureBuilder(
  dailyGiftSchema,
  {
    min_value_credits: 1_000,
    max_value_credits: 2_000,
    resets_at: '2100-01-01T00:00:00.000Z',
    is_first: true,
    received: null,
  },
)

/** An open store with the VIP offer and no deal, for a saved account without a refinery. */
export const buildShopResponse = fixtureBuilder(apiRoutes.shop.getShop.responses[200], {
  enabled: true,
  account_required: false,
  daily_gift: null,
  deals: [],
  vip: buildShopVip(),
})
