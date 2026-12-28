import type { ShopCheckoutResponse, ShopDeal, ShopResponse } from '@beltwork/contracts'
import type { DeepReadonly, ShopDeal as DealDefinition } from '@beltwork/game-config'
import { and, eq, inArray, isNull } from 'drizzle-orm'
import { journalEntryMatchOfGoal } from '../application/objectives/objective-progress.js'
import type { OpenedCheckout, PaymentProvider } from '../application/ports/payments.js'
import type { Database, Tx } from '../db/client.js'
import { players, purchases, shopOffers } from '../db/schema.js'
import { ApiError } from '../errors/api-error.js'
import { DrizzleObjectiveJournal } from '../infra/objective-journal.js'
import type { AppServices } from '../types/api.js'
import { applyCheckoutState } from './purchase.service.js'

type Deal = DeepReadonly<DealDefinition>
type Purchase = typeof purchases.$inferSelect

/** Stripe keeps a checkout open for at least 30 minutes. */
const CHECKOUT_DURATION_MS = 35 * 60 * 1000

/** A checkout that the provider has not answered by then never will be. */
const CHECKOUT_CREATION_TIMEOUT_MS = 60 * 1000

/** The player has the deal, or is paying for it. */
const BOUGHT_STATUSES = ['processing', 'paid', 'refunded'] as const

export async function getShopForPlayer(
  services: AppServices,
  playerId: string,
): Promise<ShopResponse> {
  const enabled = isShopOpen(services)
  return {
    enabled,
    account_required: await needsAccount(services, playerId),
    deals: enabled ? await listAvailableDeals(services, playerId) : [],
    vip: null,
  }
}

/** The first call for a player and a deal starts the time limit, wherever the deal is shown. */
export async function showDealToPlayer(
  services: AppServices,
  playerId: string,
  dealId: string,
): Promise<ShopDeal> {
  const { definition, deal } = await requireAvailableDeal(services, playerId, dealId)
  if (deal.ends_at !== null) {
    return deal
  }
  const endsAt = await startOffer(services, playerId, definition)
  return { ...deal, ends_at: endsAt.toISOString() }
}

/**
 * Opens the provider's payment form for a deal. A player has one unfinished checkout per deal, which a
 * second request returns, so they cannot pay twice. The provider is called outside any transaction.
 * A checkout opened in time may be paid after the end of the offer.
 */
export async function createCheckoutForPlayer(
  services: AppServices,
  playerId: string,
  dealId: string,
): Promise<ShopCheckoutResponse> {
  const { definition, deal } = await requireAvailableDeal(services, playerId, dealId)
  const { payments } = services
  if (payments === null) {
    throw new ApiError('payments_unavailable')
  }
  if (await needsAccount(services, playerId)) {
    throw new ApiError('account_required')
  }
  if (deal.ends_at === null) {
    await startOffer(services, playerId, definition)
  }

  await closeStaleCheckout(services, payments, playerId, dealId)
  const purchase = await openPurchase(services, playerId, definition)
  if (purchase.checkoutClientSecret !== null) {
    return { client_secret: purchase.checkoutClientSecret }
  }
  return openCheckout(services, payments, purchase)
}

function isShopOpen(services: Pick<AppServices, 'env' | 'payments'>): boolean {
  return services.env.SHOP_ENABLED && services.payments !== null
}

/** A guest who loses the browser's session would lose what they paid for. */
async function needsAccount(services: Pick<AppServices, 'db'>, playerId: string): Promise<boolean> {
  const [player] = await services.db
    .select({ authType: players.authType })
    .from(players)
    .where(eq(players.id, playerId))
  return player?.authType === 'guest'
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
  const goals = new Map(
    services.catalog.config.objectives.objectives.map(({ id, goal }) => [id, goal]),
  )
  const unlockedAt = await new DrizzleObjectiveJournal(services.db).firstMatchedAt(
    playerId,
    deals.map((deal) => {
      const goal = goals.get(deal.unlock_objective_id)
      if (goal === undefined) {
        throw new Error(`the deal ${deal.id} names an unknown objective`)
      }
      return journalEntryMatchOfGoal(goal)
    }),
  )
  return new Set(deals.filter((_deal, index) => unlockedAt[index] !== null).map(({ id }) => id))
}

async function readBoughtDealIds(
  db: Database | Tx,
  playerId: string,
): Promise<ReadonlySet<string>> {
  const rows = await db
    .select({ dealId: purchases.dealId })
    .from(purchases)
    .where(and(eq(purchases.playerId, playerId), inArray(purchases.status, [...BOUGHT_STATUSES])))
  return new Set(rows.map((row) => row.dealId))
}

function toDeal(deal: Deal, endsAt: Date | null): ShopDeal {
  return {
    id: deal.id,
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
): Promise<{ definition: Deal; deal: ShopDeal }> {
  const definition = services.catalog.config.shop.deals.find(({ id }) => id === dealId)
  if (!isShopOpen(services) || definition === undefined) {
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

/**
 * Asks the provider how a checkout past its end went, since its event may be late or lost. A paid
 * one gives its contents here, and the deal is then bought.
 */
async function closeStaleCheckout(
  services: AppServices,
  payments: PaymentProvider,
  playerId: string,
  dealId: string,
): Promise<void> {
  const now = services.clock.now().getTime()
  const [purchase] = await services.db
    .select()
    .from(purchases)
    .where(
      and(
        eq(purchases.playerId, playerId),
        eq(purchases.dealId, dealId),
        eq(purchases.status, 'open'),
      ),
    )
  if (purchase === undefined) {
    return
  }
  if (purchase.checkoutSessionId === null) {
    if (purchase.createdAt.getTime() + CHECKOUT_CREATION_TIMEOUT_MS <= now) {
      await failCheckout(services, purchase.id)
    }
    return
  }
  if (purchase.expiresAt.getTime() > now) {
    return
  }
  const checkout = await askProvider(services, () =>
    payments.readCheckout(purchase.checkoutSessionId ?? ''),
  )
  await applyCheckoutState(services, checkout)
}

/** The unfinished purchase of the deal, or a new one. */
async function openPurchase(
  services: AppServices,
  playerId: string,
  deal: Deal,
): Promise<Purchase> {
  return services.stationTransactions.run(async (tx) => {
    const stationId = await services.stationRepository.findStationIdOfPlayer(tx, playerId)
    if (stationId === null || !(await services.stationTransactions.lockStation(tx, stationId))) {
      throw new ApiError('deal_not_available')
    }
    if ((await readBoughtDealIds(tx, playerId)).has(deal.id)) {
      throw new ApiError('deal_not_available')
    }
    const [open] = await tx
      .select()
      .from(purchases)
      .where(
        and(
          eq(purchases.playerId, playerId),
          eq(purchases.dealId, deal.id),
          eq(purchases.status, 'open'),
        ),
      )
    if (open !== undefined) {
      return open
    }

    const createdAt = services.clock.now()
    const [created] = await tx
      .insert(purchases)
      .values({
        playerId,
        dealId: deal.id,
        dealName: deal.name,
        credits: deal.contents.credits,
        resources: deal.contents.resources.map((line) => ({ ...line })),
        amountCents: deal.price_cents,
        currency: deal.currency,
        createdAt,
        expiresAt: new Date(createdAt.getTime() + CHECKOUT_DURATION_MS),
      })
      .returning()
    if (created === undefined) {
      throw new Error('the purchase was not inserted')
    }
    return created
  })
}

async function openCheckout(
  services: AppServices,
  payments: PaymentProvider,
  purchase: Purchase,
): Promise<ShopCheckoutResponse> {
  let checkout: OpenedCheckout
  try {
    checkout = await askProvider(services, () =>
      payments.createCheckout({
        purchaseId: purchase.id,
        dealId: purchase.dealId,
        amountCents: purchase.amountCents,
        currency: purchase.currency,
        expiresAt: purchase.expiresAt,
      }),
    )
  } catch (error) {
    await failCheckout(services, purchase.id)
    throw error
  }
  await services.db
    .update(purchases)
    .set({
      checkoutSessionId: checkout.checkoutSessionId,
      checkoutClientSecret: checkout.clientSecret,
    })
    .where(eq(purchases.id, purchase.id))
  return { client_secret: checkout.clientSecret }
}

/** Only without a form: another request for the same purchase may have got one meanwhile. */
async function failCheckout(services: Pick<AppServices, 'db'>, purchaseId: string): Promise<void> {
  await services.db
    .update(purchases)
    .set({ status: 'failed' })
    .where(
      and(
        eq(purchases.id, purchaseId),
        eq(purchases.status, 'open'),
        isNull(purchases.checkoutSessionId),
      ),
    )
}

/** The provider's message may quote the request, so only its codes are logged. */
async function askProvider<T>(
  services: Pick<AppServices, 'logger'>,
  ask: () => Promise<T>,
): Promise<T> {
  try {
    return await ask()
  } catch (error) {
    const { type, code, statusCode, requestId } = error as Record<string, unknown>
    services.logger.error({ type, code, statusCode, requestId }, 'payment_provider_failed')
    throw new ApiError('payments_unavailable')
  }
}
