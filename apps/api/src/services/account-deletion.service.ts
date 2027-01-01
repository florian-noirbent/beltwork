import { and, eq, gt, inArray, isNotNull, ne } from 'drizzle-orm'
import type { Tx } from '../db/client.js'
import { lockOpenPurchases, lockPlayerRowForDeletion } from '../db/row-locks.js'
import { chatBlocks, chatMessages, chatReports, purchases, vipSubscriptions } from '../db/schema.js'
import { ApiError } from '../errors/api-error.js'
import { notifyLiveUpdate } from '../infra/live-update-channel.js'
import type { AppleAccess, AppleClient, AppServices } from '../types/api.js'
import { assertCurrentPassword, readAppleIdentities } from './auth.service.js'
import { closeCheckout } from './checkout.service.js'
import { askSubscriptionProvider } from './payment-provider.js'
import { deletePlayerUnderStationLock } from './session.service.js'
import { refreshVipSubscription } from './vip-subscription.service.js'

/** A payment may start or finish while the previous ones are being ended. */
const MAX_ATTEMPTS = 3

type DeletionProof = {
  /** Required when the player has one. */
  password?: string
  apple?: { authorizationCode: string; client: AppleClient }
}

const CHARGING_STATUSES = ['active', 'past_due'] as const

/**
 * Deletes the player, their station, their chat messages, and the reports and blocks of them. First
 * it ends what could still charge them: their open payment forms and their subscription. When the payment provider does not answer,
 * nothing is deleted. The purchases stay, without the player.
 *
 * Apple lets only the buyer end a subscription, so the app tells them to before they delete.
 *
 * With a code of a new Apple sign-in it also ends the game's access to the Apple account. A code that
 * Apple refuses deletes nothing.
 */
export async function deleteAccount(
  services: AppServices,
  playerId: string,
  { password, apple }: DeletionProof,
): Promise<void> {
  await assertCurrentPassword(services, playerId, password)
  const appleAccess = await exchangeAppleCode(services, playerId, apple)

  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt += 1) {
    await endPayments(services, playerId)
    try {
      await deletePlayerUnderStationLock(services, playerId, {
        beforeDelete: (tx) => prepareDeletion(services, tx, playerId),
      })
      services.logger.info({ playerId }, 'account_deleted')
      await revokeAppleAccess(services, appleAccess)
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

/**
 * Before anything is deleted, so that the app can ask again, or delete without a code. `null` when
 * there is nothing to revoke.
 */
async function exchangeAppleCode(
  { appleSignIn, db, logger }: AppServices,
  playerId: string,
  apple: DeletionProof['apple'],
): Promise<AppleAccess | null> {
  if (appleSignIn === null || apple === undefined) {
    return null
  }
  const appleIds = await readAppleIdentities({ db }, playerId)
  if (appleIds.length === 0) {
    return null
  }
  try {
    return await appleSignIn.exchangeCode(apple.authorizationCode, apple.client, appleIds)
  } catch (error) {
    logger.warn({ err: error }, 'apple_code_refused')
    throw new ApiError('invalid_apple_token')
  }
}

async function revokeAppleAccess(
  { appleSignIn, logger }: Pick<AppServices, 'appleSignIn' | 'logger'>,
  access: AppleAccess | null,
): Promise<void> {
  if (appleSignIn === null || access === null) {
    return
  }
  try {
    await appleSignIn.revokeAccess(access)
  } catch (error) {
    logger.warn({ err: error }, 'apple_access_not_revoked')
  }
}

/** Rolls the deletion back. */
class PaymentStillOpenError extends Error {}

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
    .select({ store: vipSubscriptions.store, subscriptionId: vipSubscriptions.subscriptionId })
    .from(vipSubscriptions)
    .where(isChargingSubscription(playerId))
  for (const subscription of subscriptions) {
    await askSubscriptionProvider(services, subscription.store, (provider) =>
      provider.endSubscription(subscription.subscriptionId),
    )
    await refreshVipSubscription(services, subscription)
  }
}

/** One that the game can stop. */
function isChargingSubscription(playerId: string) {
  return and(
    eq(vipSubscriptions.playerId, playerId),
    ne(vipSubscriptions.store, 'apple'),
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
  const messages = await tx.delete(chatMessages).where(eq(chatMessages.playerId, playerId))
  if ((messages.rowCount ?? 0) > 0) {
    await notifyLiveUpdate(tx, { kind: 'chat_removed' })
  }
  await tx.delete(chatReports).where(eq(chatReports.reportedPlayerId, playerId))
  await tx.delete(chatBlocks).where(eq(chatBlocks.blockedPlayerId, playerId))
}
