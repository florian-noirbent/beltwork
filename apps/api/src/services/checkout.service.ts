import type { ShopCheckoutResponse } from '@beltwork/contracts'
import { and, eq, isNull } from 'drizzle-orm'
import type { CheckoutOrder } from '../application/ports/payments.js'
import type { Tx } from '../db/client.js'
import { players, purchases } from '../db/schema.js'
import { ApiError } from '../errors/api-error.js'
import type { AppServices } from '../types/api.js'
import { askProvider } from './payment-provider.js'
import { applyCheckoutState } from './purchase.service.js'

type Purchase = typeof purchases.$inferSelect

/** Stripe keeps a checkout open for at least 30 minutes. */
const CHECKOUT_DURATION_MS = 35 * 60 * 1000

/** A checkout that the provider has not answered by then never will be. */
const CHECKOUT_CREATION_TIMEOUT_MS = 60 * 1000

export type CheckoutRequest = {
  readonly playerId: string
  readonly billing: CheckoutOrder['billing']
  readonly product: Pick<
    Purchase,
    'productId' | 'productName' | 'credits' | 'resources' | 'amountCents' | 'currency'
  >
  /** The buyer has just asked for the delivery right away, which the purchase records. */
  readonly immediateDelivery: boolean
  /** Runs under the station lock, and throws when the player may not buy the product now. */
  readonly assertSellable: (tx: Tx) => Promise<void>
}

/** A guest who loses the browser's session would lose what they paid for. */
export async function needsAccount(
  services: Pick<AppServices, 'db'>,
  playerId: string,
): Promise<boolean> {
  const [player] = await services.db
    .select({ authType: players.authType })
    .from(players)
    .where(eq(players.id, playerId))
  return player?.authType === 'guest'
}

/**
 * Opens the provider's payment form for a product. A player has one unfinished checkout per
 * product, which a second request returns, so they cannot pay twice.
 */
export async function openCheckout(
  services: AppServices,
  request: CheckoutRequest,
): Promise<ShopCheckoutResponse> {
  await closeStaleCheckout(services, request.playerId, request.product.productId)
  const { purchase, isNew } = await openPurchase(services, request)
  if (purchase.checkoutClientSecret !== null) {
    return { client_secret: purchase.checkoutClientSecret }
  }
  try {
    return await openForm(services, purchase, request.billing)
  } catch (error) {
    if (isNew) {
      await failCheckout(services, purchase.id)
      throw error
    }
    // The request that made the purchase is opening the same form, and may have it by now.
    const clientSecret = await readClientSecret(services, purchase.id)
    if (clientSecret === null) {
      throw error
    }
    return { client_secret: clientSecret }
  }
}

function isOpenPurchase(playerId: string, productId: string) {
  return and(
    eq(purchases.playerId, playerId),
    eq(purchases.productId, productId),
    eq(purchases.status, 'open'),
  )
}

/**
 * Asks the provider how a checkout past its end went, since its event may be late or lost. A paid
 * one gives its contents here, and the product is then bought.
 */
async function closeStaleCheckout(
  services: AppServices,
  playerId: string,
  productId: string,
): Promise<void> {
  const now = services.clock.now().getTime()
  const [purchase] = await services.db
    .select()
    .from(purchases)
    .where(isOpenPurchase(playerId, productId))
  if (purchase === undefined) {
    return
  }
  const { checkoutSessionId } = purchase
  if (checkoutSessionId === null) {
    if (purchase.createdAt.getTime() + CHECKOUT_CREATION_TIMEOUT_MS <= now) {
      await failCheckout(services, purchase.id)
    }
    return
  }
  if (purchase.expiresAt.getTime() > now) {
    return
  }
  await applyCheckoutState(
    services,
    await askProvider(services, (payments) => payments.readCheckout(checkoutSessionId)),
  )
}

/** The unfinished purchase of the product, or a new one. */
async function openPurchase(
  services: AppServices,
  request: CheckoutRequest,
): Promise<{ purchase: Purchase; isNew: boolean }> {
  const { playerId, product, immediateDelivery, assertSellable } = request
  return services.stationTransactions.run(async (tx) => {
    const stationId = await services.stationRepository.findStationIdOfPlayer(tx, playerId)
    if (stationId === null || !(await services.stationTransactions.lockStation(tx, stationId))) {
      throw new ApiError('deal_not_available')
    }
    await assertSellable(tx)
    const now = services.clock.now()
    const [open] = await tx
      .select()
      .from(purchases)
      .where(isOpenPurchase(playerId, product.productId))
    if (open !== undefined) {
      if (immediateDelivery) {
        await tx
          .update(purchases)
          .set({ deliveryRequestedAt: now })
          .where(eq(purchases.id, open.id))
      }
      return { purchase: open, isNew: false }
    }

    const [created] = await tx
      .insert(purchases)
      .values({
        ...product,
        playerId,
        deliveryRequestedAt: immediateDelivery ? now : null,
        createdAt: now,
        expiresAt: new Date(now.getTime() + CHECKOUT_DURATION_MS),
      })
      .returning()
    if (created === undefined) {
      throw new Error('the purchase was not inserted')
    }
    return { purchase: created, isNew: true }
  })
}

async function openForm(
  services: AppServices,
  purchase: Purchase,
  billing: CheckoutOrder['billing'],
): Promise<ShopCheckoutResponse> {
  const checkout = await askProvider(services, (payments) =>
    payments.createCheckout({
      purchaseId: purchase.id,
      productId: purchase.productId,
      billing,
      amountCents: purchase.amountCents,
      currency: purchase.currency,
      expiresAt: purchase.expiresAt,
    }),
  )
  const [stored] = await services.db
    .update(purchases)
    .set({
      checkoutSessionId: checkout.checkoutSessionId,
      checkoutClientSecret: checkout.clientSecret,
    })
    .where(eq(purchases.id, purchase.id))
    .returning({ playerId: purchases.playerId })
  if (stored?.playerId == null) {
    // The player deleted their account while the form was opening.
    await closeCheckout(services, checkout.checkoutSessionId)
    throw new ApiError('deal_not_available')
  }
  return { client_secret: checkout.clientSecret }
}

/** Makes sure that nobody can pay it any more. One that is already paid gives its contents. */
export async function closeCheckout(
  services: AppServices,
  checkoutSessionId: string,
): Promise<void> {
  await applyCheckoutState(
    services,
    await askProvider(services, (payments) => payments.closeCheckout(checkoutSessionId)),
  )
}

async function readClientSecret(
  services: Pick<AppServices, 'db'>,
  purchaseId: string,
): Promise<string | null> {
  const [purchase] = await services.db
    .select({ clientSecret: purchases.checkoutClientSecret })
    .from(purchases)
    .where(eq(purchases.id, purchaseId))
  return purchase?.clientSecret ?? null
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
