import {
  type Language,
  shopStoreSchema,
  type AppStore,
  type ShopCheckoutResponse,
  type ShopDeal,
  type ShopResponse,
  type ShopStore,
  type StoreOrderResponse,
} from '@beltwork/contracts'
import type { DeepReadonly, ShopDeal as DealDefinition } from '@beltwork/game-config'
import { and, eq, inArray } from 'drizzle-orm'
import type { Database, Tx } from '../db/client.js'
import { purchases, shopOffers } from '../db/schema.js'
import { ApiError } from '../errors/api-error.js'
import type { AppServices } from '../types/api.js'
import { needsAccount, openCheckout, openStoreOrder } from './checkout.service.js'
import { readDailyGift } from './daily-gift.service.js'
import { readReachedObjectiveIds } from './objectives.service.js'
import { isShopOpen } from './payment-provider.js'
import { readShopVip } from './vip.service.js'

type Deal = DeepReadonly<DealDefinition>

/** The player has the deal, or is paying for it. */
const BOUGHT_STATUSES = ['processing', 'paid', 'refunded'] as const

export async function getShopForPlayer(
  services: AppServices,
  playerId: string,
  store: ShopStore,
): Promise<ShopResponse> {
  const enabled = isShopOpen(services, store)
  return {
    enabled,
    account_required: await needsAccount(services, playerId),
    daily_gift: await readDailyGift(services, playerId),
    deals: enabled ? await listAvailableDeals(services, playerId) : [],
    vip: await readShopVip(services, playerId, store),
  }
}

/** The first call for a player and a deal starts the time limit, wherever the deal is shown. */
export async function showDealToPlayer(
  services: AppServices,
  playerId: string,
  dealId: string,
): Promise<ShopDeal> {
  const { definition, deal } = await requireAvailableDeal(
    services,
    playerId,
    dealId,
    shopStoreSchema.options,
  )
  if (deal.ends_at !== null) {
    return deal
  }
  const endsAt = await startOffer(services, playerId, definition)
  return { ...deal, ends_at: endsAt.toISOString() }
}

/** A checkout opened in time may be paid after the end of the offer. */
export async function createCheckoutForPlayer(
  services: AppServices,
  playerId: string,
  dealId: string,
  immediateDelivery: boolean,
  language: Language,
): Promise<ShopCheckoutResponse> {
  return openCheckout(services, {
    ...(await prepareDealPurchase(services, playerId, dealId, 'web')),
    billing: 'once',
    immediateDelivery,
    language,
  })
}

export async function createStoreOrderForPlayer(
  services: AppServices,
  playerId: string,
  dealId: string,
  store: AppStore,
): Promise<StoreOrderResponse> {
  const request = await prepareDealPurchase(services, playerId, dealId, store)
  return {
    order_token: await openStoreOrder(services, {
      ...request,
      store,
      immediateDelivery: false,
      language: null,
    }),
    store_product_id: request.storeProductId,
  }
}

async function prepareDealPurchase(
  services: AppServices,
  playerId: string,
  dealId: string,
  store: ShopStore,
) {
  const { definition, deal } = await requireAvailableDeal(services, playerId, dealId, [store])
  if (await needsAccount(services, playerId)) {
    throw new ApiError('account_required')
  }
  if (deal.ends_at === null) {
    await startOffer(services, playerId, definition)
  }
  return {
    playerId,
    storeProductId: deal.store_product_id,
    product: {
      productId: deal.id,
      productName: deal.name,
      amountCents: deal.price_cents,
      currency: deal.currency,
      credits: deal.credits,
      resources: deal.resources,
    },
    assertSellable: async (tx: Tx) => {
      if ((await readBoughtDealIds(tx, playerId)).has(deal.id)) {
        throw new ApiError('deal_not_available')
      }
    },
  }
}

async function listAvailableDeals(
  services: Pick<AppServices, 'db' | 'catalog' | 'clock'>,
  playerId: string,
): Promise<ShopDeal[]> {
  const { deals } = services.catalog.config.shop
  const [unlocked, bought, offers] = await Promise.all([
    readUnlockedDealIds(services, playerId),
    readBoughtDealIds(services.db, playerId),
    services.db
      .select({ dealId: shopOffers.dealId, endsAt: shopOffers.endsAt })
      .from(shopOffers)
      .where(eq(shopOffers.playerId, playerId)),
  ])
  const endsAtByDeal = new Map(offers.map((offer) => [offer.dealId, offer.endsAt]))
  const now = services.clock.now()

  return deals.flatMap((deal) => {
    const endsAt = endsAtByDeal.get(deal.id) ?? null
    const isOver = endsAt !== null && endsAt <= now
    return unlocked.has(deal.id) && !bought.has(deal.id) && !isOver ? [toDeal(deal, endsAt)] : []
  })
}

async function readUnlockedDealIds(
  services: Pick<AppServices, 'db' | 'catalog'>,
  playerId: string,
): Promise<ReadonlySet<string>> {
  const { deals } = services.catalog.config.shop
  const reached = await readReachedObjectiveIds(
    services,
    playerId,
    deals.map((deal) => deal.unlock_objective_id),
  )
  return new Set(deals.filter((deal) => reached.has(deal.unlock_objective_id)).map(({ id }) => id))
}

async function readBoughtDealIds(
  db: Database | Tx,
  playerId: string,
): Promise<ReadonlySet<string>> {
  const rows = await db
    .select({ productId: purchases.productId })
    .from(purchases)
    .where(and(eq(purchases.playerId, playerId), inArray(purchases.status, [...BOUGHT_STATUSES])))
  return new Set(rows.map((row) => row.productId))
}

function toDeal(deal: Deal, endsAt: Date | null): ShopDeal {
  return {
    id: deal.id,
    store_product_id: deal.store_product_id,
    name: deal.name,
    description: deal.description,
    price_cents: deal.price_cents,
    currency: deal.currency,
    credits: deal.contents.credits,
    resources: deal.contents.resources.map((line) => ({ ...line })),
    ends_at: endsAt?.toISOString() ?? null,
  }
}

async function requireAvailableDeal(
  services: AppServices,
  playerId: string,
  dealId: string,
  /** One of them must be open. */
  stores: readonly ShopStore[],
): Promise<{ definition: Deal; deal: ShopDeal }> {
  const definition = services.catalog.config.shop.deals.find(({ id }) => id === dealId)
  if (!stores.some((store) => isShopOpen(services, store)) || definition === undefined) {
    throw new ApiError('deal_not_available')
  }
  const deal = (await listAvailableDeals(services, playerId)).find(({ id }) => id === dealId)
  if (deal === undefined) {
    throw new ApiError('deal_not_available')
  }
  return { definition, deal }
}

/** Another tab may have started it first: its end stands. */
async function startOffer(
  services: Pick<AppServices, 'db' | 'clock'>,
  playerId: string,
  deal: Deal,
): Promise<Date> {
  const shownAt = services.clock.now()
  const endsAt = new Date(shownAt.getTime() + deal.offer_duration_minutes * 60 * 1000)
  const isOffer = and(eq(shopOffers.playerId, playerId), eq(shopOffers.dealId, deal.id))
  await services.db
    .insert(shopOffers)
    .values({ playerId, dealId: deal.id, shownAt, endsAt })
    .onConflictDoNothing()
  const [offer] = await services.db
    .select({ endsAt: shopOffers.endsAt })
    .from(shopOffers)
    .where(isOffer)
  if (offer === undefined) {
    throw new Error('the shop offer was not stored')
  }
  return offer.endsAt
}
