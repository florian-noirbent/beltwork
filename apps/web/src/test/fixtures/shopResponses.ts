import { apiRoutes, shopResponseSchema, type ShopDeal, type ShopVip } from '@beltwork/contracts'
import { fixtureBuilder } from './apiResponses'

const dealSchema = shopResponseSchema.shape.deals.element
const vipSchema = shopResponseSchema.shape.vip.unwrap()

/** That the player has not seen yet. */
export const buildShopDeal: (overrides?: Partial<ShopDeal>) => ShopDeal = fixtureBuilder(
  dealSchema,
  {
    id: 'starter_pack',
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
  name: 'VIP',
  description: 'Queue buildings and fly faster.',
  price_cents: 500,
  currency: 'usd',
  status: 'none',
  paid_until: null,
})

/** An open store with the VIP offer and no deal, for a saved account. */
export const buildShopResponse = fixtureBuilder(apiRoutes.shop.getShop.responses[200], {
  enabled: true,
  account_required: false,
  deals: [],
  vip: buildShopVip(),
})
