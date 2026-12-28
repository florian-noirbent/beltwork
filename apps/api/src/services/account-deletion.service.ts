import { and, eq, gt, inArray, isNotNull } from 'drizzle-orm'
import type { Tx } from '../db/client.js'
import { lockOpenPurchases, lockPlayerRowForDeletion } from '../db/row-locks.js'
import { chatMessages, players, purchases, vipSubscriptions } from '../db/schema.js'
import { ApiError } from '../errors/api-error.js'
import type { AppServices } from '../types/api.js'
import { verifySignInPassword } from '../utils/passwords.js'
import { closeCheckout } from './checkout.service.js'
import { askProvider } from './payment-provider.js'
import { deletePlayerUnderStationLock } from './session.service.js'
import { refreshVipSubscription } from './vip-subscription.service.js'

/** A payment may start or finish while the previous ones are being ended. */
const MAX_ATTEMPTS = 3

const CHARGING_STATUSES = ['active', 'past_due'] as const

/**
 * Deletes the player, their station and their chat messages. First it ends what could still charge
 * them: their open payment forms and their subscription. When the payment provider does not answer,
 * nothing is deleted. The purchases stay, without the player.
 */
export async function deleteAccount(
  services: AppServices,
  playerId: string,
  password: string | undefined,
): Promise<void> {
  await assertPassword(services, playerId, password)

  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt += 1) {
    await endPayments(services, playerId)
    try {
      await deletePlayerUnderStationLock(services, playerId, {
        beforeDelete: (tx) => prepareDeletion(services, tx, playerId),
      })
      services.logger.info({ playerId }, 'account_deleted')
      return
    } catch (error) {
      if (!(error instanceof PaymentStillOpenError)) {
        throw error
      }
    }
  }
  services.logger.error({ playerId }, 'account_deletion_payments_kept_opening')
  throw new ApiError('payments_unavailable')
}

/** Rolls the deletion back. */
class PaymentStillOpenError extends Error {}

async function assertPassword(
  services: Pick<AppServices, 'db'>,
  playerId: string,
  password: string | undefined,
): Promise<void> {
  const [player] = await services.db
    .select({ passwordHash: players.passwordHash })
    .from(players)
    .where(eq(players.id, playerId))
  if (player === undefined || player.passwordHash === null) {
    return
  }
  if (password === undefined || !(await verifySignInPassword(password, player.passwordHash))) {
    throw new ApiError('invalid_credentials')
  }
}

async function endPayments(services: AppServices, playerId: string): Promise<void> {
  // The checkouts first: closing one may tell that it was paid, and opened a subscription.
  const openCheckouts = await services.db
    .select({ checkoutSessionId: purchases.checkoutSessionId })
    .from(purchases)
    .where(
      and(
        eq(purchases.playerId, playerId),
        eq(purchases.status, 'open'),
        isNotNull(purchases.checkoutSessionId),
        gt(purchases.expiresAt, services.clock.now()),
      ),
    )
  for (const { checkoutSessionId } of openCheckouts) {
    if (checkoutSessionId !== null) {
      await closeCheckout(services, checkoutSessionId)
    }
  }

  const subscriptions = await services.db
    .select({ subscriptionId: vipSubscriptions.subscriptionId })
    .from(vipSubscriptions)
    .where(isChargingSubscription(playerId))
  for (const { subscriptionId } of subscriptions) {
    await askProvider(services, (payments) => payments.endSubscription(subscriptionId))
    await refreshVipSubscription(services, subscriptionId)
  }
}

function isChargingSubscription(playerId: string) {
  return and(
    eq(vipSubscriptions.playerId, playerId),
    inArray(vipSubscriptions.status, [...CHARGING_STATUSES]),
  )
}

/** Under the station lock, which every new purchase and subscription of the player takes. */
async function prepareDeletion(
  services: Pick<AppServices, 'clock'>,
  tx: Tx,
  playerId: string,
): Promise<void> {
  // A form that opens from now on finds its purchase without a player, and closes (`openCheckout`).
  const open = await lockOpenPurchases(tx, playerId)
  const now = services.clock.now()
  const canStillBePaid = open.some(
    (purchase) => purchase.checkoutSessionId !== null && purchase.expiresAt > now,
  )
  const [charging] = await tx
    .select({ id: vipSubscriptions.id })
    .from(vipSubscriptions)
    .where(isChargingSubscription(playerId))
    .limit(1)
  if (canStillBePaid || charging !== undefined) {
    throw new PaymentStillOpenError()
  }

  // Before the messages, so that one being posted is either deleted here or refused.
  await lockPlayerRowForDeletion(tx, playerId)
  await tx.delete(chatMessages).where(eq(chatMessages.playerId, playerId))
}
