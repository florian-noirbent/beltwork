import { and, eq, inArray } from 'drizzle-orm'
import type { CheckoutState, PaymentEvent } from '../application/ports/payments.js'
import type { Tx } from '../db/client.js'
import { purchases } from '../db/schema.js'
import type { AppServices } from '../types/api.js'
import { sendPurchaseConfirmation } from './purchase-confirmation.service.js'
import { grantToStation } from './station-grant.service.js'
import { refreshRefundedVip, refreshVipSubscription } from './vip-subscription.service.js'

type Purchase = typeof purchases.$inferSelect

export type DeliveredPurchase = Purchase & { readonly paidAt: Date }

/** The provider sends an event again until it is answered, so each one may arrive several times. */
export async function applyPaymentEvent(services: AppServices, event: PaymentEvent): Promise<void> {
  switch (event.kind) {
    case 'checkout':
      return applyCheckoutState(services, event)
    case 'subscription':
      return refreshVipSubscription(services, {
        store: 'web',
        subscriptionId: event.subscriptionId,
      })
    case 'refund':
      await markRefunded(services, event.paymentId)
      return refreshRefundedVip(services, event.paymentId)
  }
}

/**
 * Brings a purchase to the state of its checkout in Stripe. The buyer of a paid one gets one email
 * that confirms it.
 */
export async function applyCheckoutState(
  services: AppServices,
  checkout: CheckoutState,
): Promise<void> {
  if (checkout.status === 'open') {
    return
  }
  const [known] = await services.db
    .select({ id: purchases.id })
    .from(purchases)
    .where(eq(purchases.checkoutSessionId, checkout.checkoutSessionId))
  if (known === undefined) {
    // Another product of the same Stripe account may use Checkout too.
    services.logger.warn(
      { checkoutSessionId: checkout.checkoutSessionId },
      'purchase_of_checkout_not_found',
    )
    return
  }
  const { status, paymentId, subscriptionId } = checkout
  const delivered = await applyPurchaseState(services, known.id, {
    status,
    paymentId,
    subscriptionId,
  })
  if (delivered !== null) {
    await sendPurchaseConfirmation(services, delivered)
  }
}

export type PurchaseState = Pick<CheckoutState, 'paymentId' | 'subscriptionId'> & {
  readonly status: Exclude<CheckoutState['status'], 'open'>
}

/**
 * Brings a purchase of any store to a state. A paid one gives its contents, once: the status is read
 * again under the station lock and changes in the transaction of the grant. Answers the purchase when
 * this call delivered it.
 */
export async function applyPurchaseState(
  services: AppServices,
  purchaseId: string,
  state: PurchaseState,
): Promise<DeliveredPurchase | null> {
  const { status, paymentId, subscriptionId } = state
  const byId = eq(purchases.id, purchaseId)
  const [known] = await services.db
    .select({ playerId: purchases.playerId, store: purchases.store })
    .from(purchases)
    .where(byId)
  if (known === undefined) {
    throw new Error(`the purchase ${purchaseId} is gone`)
  }

  if (subscriptionId !== null) {
    // First, so that a failure leaves the purchase unfinished and is tried again.
    await refreshVipSubscription(services, { store: known.store, subscriptionId }, purchaseId)
  }

  return services.stationTransactions.run(async (tx) => {
    const stationId =
      known.playerId === null
        ? null
        : await services.stationRepository.findStationIdOfPlayer(tx, known.playerId)
    if (stationId !== null) {
      await services.stationTransactions.lockStation(tx, stationId)
    }
    const [purchase] = await tx.select().from(purchases).where(byId)
    if (purchase === undefined || purchase.paidAt !== null) {
      return null
    }
    if (status !== 'paid') {
      await tx
        .update(purchases)
        .set({ status, paymentId })
        .where(and(byId, inArray(purchases.status, ['open', 'processing'])))
      return null
    }

    const paidAt = services.clock.now()
    await tx.update(purchases).set({ status: 'paid', paymentId, paidAt }).where(byId)
    if (subscriptionId !== null) {
      return { ...purchase, paidAt }
    }
    if (stationId === null) {
      services.logger.error({ purchaseId }, 'purchase_paid_without_station')
      return null
    }
    await grantPurchase(services, tx, stationId, purchase, paidAt)
    services.logger.info({ purchaseId, productId: purchase.productId }, 'purchase_granted')
    return { ...purchase, paidAt }
  })
}

async function grantPurchase(
  services: AppServices,
  tx: Tx,
  stationId: string,
  purchase: Purchase,
  paidAt: Date,
): Promise<void> {
  await grantToStation(services, tx, {
    stationId,
    at: paidAt,
    credits: purchase.credits,
    resources: purchase.resources,
    ledgerKind: 'shop_grant',
    journal: {
      eventType: 'shop.purchase.received.v1',
      importance: 'important',
      description: `${purchase.productName} received. Thank you for supporting the game.`,
      metadata: { deal_id: purchase.productId },
    },
  })
}

/** The player keeps the contents, which may be spent, and cannot buy the deal again. */
async function markRefunded(
  services: Pick<AppServices, 'db' | 'logger'>,
  paymentId: string,
): Promise<void> {
  const refunded = await services.db
    .update(purchases)
    .set({ status: 'refunded' })
    .where(and(eq(purchases.paymentId, paymentId), eq(purchases.status, 'paid')))
    .returning({ id: purchases.id })
  for (const { id } of refunded) {
    services.logger.info({ purchaseId: id }, 'purchase_refunded')
  }
}
