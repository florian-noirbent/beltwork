import type { ShopStore } from '@beltwork/contracts'
import { isVip } from '@beltwork/domain'
import { and, desc, eq, inArray, lt, ne } from 'drizzle-orm'
import type { SubscriptionState } from '../application/ports/payments.js'
import { settleStation } from '../application/settle-station.js'
import { vipEndedRecord, vipStartedRecord } from '../application/vip-journal.js'
import type { Database, Tx } from '../db/client.js'
import { purchases, vipSubscriptions } from '../db/schema.js'
import type { AppServices } from '../types/api.js'
import { askSubscriptionProvider } from './payment-provider.js'
import { settleStationDeps } from './station-settlement.js'

export type VipSubscription = typeof vipSubscriptions.$inferSelect

const MAX_REFRESH_ATTEMPTS = 5

const MS_PER_HOUR = 60 * 60 * 1000

/**
 * The end of the VIP time that a subscription gives. The provider charges a renewal some time after
 * the period ended, so one that is due to renew goes on until that charge succeeds or fails.
 */
export function vipEnd(
  services: Pick<AppServices, 'catalog'>,
  subscription: Pick<VipSubscription, 'status' | 'paidUntil'>,
): number | null {
  const { status, paidUntil } = subscription
  if (paidUntil === null) {
    return null
  }
  const graceHours = services.catalog.config.shop.vip.renewal_grace_hours
  return paidUntil.getTime() + (status === 'active' ? graceHours * MS_PER_HOUR : 0)
}

/** Newest first. */
export function readVipSubscriptions(
  db: Database | Tx,
  playerId: string,
): Promise<VipSubscription[]> {
  return db
    .select()
    .from(vipSubscriptions)
    .where(eq(vipSubscriptions.playerId, playerId))
    .orderBy(desc(vipSubscriptions.createdAt))
}

export async function refreshRefundedVip(services: AppServices, paymentId: string): Promise<void> {
  const rows = await services.db
    .select({ subscriptionId: vipSubscriptions.subscriptionId })
    .from(vipSubscriptions)
    .where(eq(vipSubscriptions.paymentId, paymentId))
  for (const { subscriptionId } of rows) {
    await refreshVipSubscription(services, { store: 'web', subscriptionId })
  }
}

/**
 * Stores what the provider says of a subscription now, and the VIP time it gives. An answer is
 * dropped and asked again when another one was stored meanwhile, so an old one never wins.
 * A subscription that must not charge again ends first.
 *
 * `purchaseId` is the purchase that it belongs to now, where that can change: a subscription of Apple
 * keeps its id when another player of the same Apple account starts it again.
 */
export async function refreshVipSubscription(
  services: AppServices,
  { store, subscriptionId }: SubscriptionRef,
  purchaseId?: string,
): Promise<void> {
  for (let attempt = 0; attempt < MAX_REFRESH_ATTEMPTS; attempt += 1) {
    const stored = await findSubscription(services.db, subscriptionId)
    const { current, canStopCharges } = await askSubscriptionProvider(
      services,
      store,
      async (provider) => ({
        current: await provider.readSubscription(subscriptionId),
        canStopCharges: provider.canStopCharges,
      }),
    )
    const origin =
      purchaseId === undefined
        ? (stored ?? (await findOrigin(services, current.purchaseId)))
        : await findOrigin(services, purchaseId)
    if (origin === null) {
      services.logger.warn({ subscriptionId }, 'purchase_of_subscription_not_found')
      return
    }
    // Google keeps a subscription until the end of the paid period, and Stripe ends it at once.
    const isOver = current.status === 'ended' || (store !== 'web' && current.status === 'cancelled')
    if (!isOver && !canStopCharges && origin.playerId === null) {
      services.logger.warn({ store, subscriptionId }, 'subscription_without_player_goes_on')
    }
    if (!isOver && canStopCharges && (origin.playerId === null || isRefunded(current))) {
      if (origin.playerId === null) {
        services.logger.error({ subscriptionId }, 'subscription_without_player_ended')
      } else {
        services.logger.info({ subscriptionId }, 'refunded_subscription_ended')
      }
      await askSubscriptionProvider(services, store, (provider) =>
        provider.endSubscription(subscriptionId),
      )
      continue
    }
    if (await storeSubscription(services, store, origin, stored ?? null, current)) {
      if (stored != null && stored.playerId !== null && stored.playerId !== origin.playerId) {
        await refreshStationVip(services, stored.playerId)
      }
      services.logger.info({ subscriptionId, status: current.status }, 'vip_subscription_stored')
      return
    }
  }
  throw new Error(`the subscription ${subscriptionId} kept changing while it was read`)
}

/** The last payment was made and gives no time: the provider would still charge the next period. */
function isRefunded({ paymentId, paidUntil }: SubscriptionState): boolean {
  return paymentId !== null && paidUntil === null
}

/**
 * Stops the older subscriptions of a player who has bought VIP again in another store, so that they
 * are not charged twice from then on. Checks before the purchase make this rare. Next to one of Apple,
 * which cannot be stopped and keeps its age when it starts again, every other one stops.
 */
export async function stopOlderSubscriptions(
  services: AppServices,
  subscriptionId: string,
): Promise<void> {
  const newest = await findSubscription(services.db, subscriptionId)
  if (newest?.status !== 'active' || newest.playerId === null) {
    return
  }
  const older = await services.db
    .select({ store: vipSubscriptions.store, subscriptionId: vipSubscriptions.subscriptionId })
    .from(vipSubscriptions)
    .where(
      and(
        eq(vipSubscriptions.playerId, newest.playerId),
        ne(vipSubscriptions.id, newest.id),
        newest.store === 'apple' ? undefined : lt(vipSubscriptions.createdAt, newest.createdAt),
        inArray(vipSubscriptions.status, ['active', 'past_due']),
      ),
    )
  for (const subscription of older) {
    services.logger.error({ ...subscription, newest: subscriptionId }, 'vip_bought_twice')
    const hasStopped = await askSubscriptionProvider(
      services,
      subscription.store,
      async (provider) => {
        if (provider.canStopCharges) {
          await provider.stopRenewal(subscription.subscriptionId)
        }
        return provider.canStopCharges
      },
    )
    if (hasStopped) {
      await refreshVipSubscription(services, subscription)
    }
  }
}

export type SubscriptionRef = { readonly store: ShopStore; readonly subscriptionId: string }

type Origin = Pick<VipSubscription, 'playerId' | 'purchaseId'>

async function findSubscription(
  db: Database | Tx,
  subscriptionId: string,
): Promise<VipSubscription | undefined> {
  const [row] = await db
    .select()
    .from(vipSubscriptions)
    .where(eq(vipSubscriptions.subscriptionId, subscriptionId))
  return row
}

async function findOrigin(
  services: Pick<AppServices, 'db'>,
  purchaseId: string | null,
): Promise<Origin | null> {
  if (purchaseId === null) {
    return null
  }
  const [purchase] = await services.db
    .select({ purchaseId: purchases.id, playerId: purchases.playerId })
    .from(purchases)
    .where(eq(purchases.id, purchaseId))
  return purchase ?? null
}

/** `false` when the stored revision is no longer the one that was read before the answer. */
async function storeSubscription(
  services: AppServices,
  store: ShopStore,
  { playerId, purchaseId }: Origin,
  stored: VipSubscription | null,
  current: SubscriptionState,
): Promise<boolean> {
  const now = services.clock.now()
  const { subscriptionId, customerId, paymentId, status, paidUntil } = current
  const values = { customerId, paymentId, status, paidUntil, updatedAt: now }
  // Only then: the player may be deleting their account, which leaves the record without them.
  const hasMoved =
    stored !== null && (stored.purchaseId !== purchaseId || stored.playerId !== playerId)

  return services.stationTransactions.run(async (tx) => {
    const stationId =
      playerId === null
        ? null
        : await services.stationRepository.findStationIdOfPlayer(tx, playerId)
    if (stationId !== null) {
      await services.stationTransactions.lockStation(tx, stationId)
    }
    const written =
      stored === null
        ? await tx
            .insert(vipSubscriptions)
            .values({ ...values, store, playerId, purchaseId, subscriptionId, createdAt: now })
            .onConflictDoNothing()
            .returning({ id: vipSubscriptions.id })
        : await tx
            .update(vipSubscriptions)
            .set({
              ...values,
              ...(hasMoved ? { playerId, purchaseId } : {}),
              revision: stored.revision + 1,
            })
            .where(
              and(
                eq(vipSubscriptions.subscriptionId, subscriptionId),
                eq(vipSubscriptions.revision, stored.revision),
              ),
            )
            .returning({ id: vipSubscriptions.id })
    if (written.length === 0) {
      return false
    }
    if (stationId !== null && playerId !== null) {
      await updateStationVip(services, tx, stationId, playerId, now)
    }
    return true
  })
}

/** After a subscription moved to another player. */
async function refreshStationVip(services: AppServices, playerId: string): Promise<void> {
  await services.stationTransactions.run(async (tx) => {
    const stationId = await services.stationRepository.findStationIdOfPlayer(tx, playerId)
    if (stationId !== null && (await services.stationTransactions.lockStation(tx, stationId))) {
      await updateStationVip(services, tx, stationId, playerId, services.clock.now())
    }
  })
}

/** What already runs on the station keeps its times. */
async function updateStationVip(
  services: AppServices,
  tx: Tx,
  stationId: string,
  playerId: string,
  now: Date,
): Promise<void> {
  const ends = (await readVipSubscriptions(tx, playerId)).flatMap(
    (subscription) => vipEnd(services, subscription) ?? [],
  )
  const vipUntil = ends.length === 0 ? null : Math.max(...ends)

  const deps = settleStationDeps(services)
  let wasVip = false
  const settled = await settleStation(deps, tx, {
    stationId,
    effectiveAt: now.getTime(),
    trigger: 'command',
    command: (state, at) => {
      wasVip = isVip(state, at)
      return { ...state, vipUntil }
    },
  })
  if (settled === null) {
    throw new Error(`the station ${stationId} of a subscription is gone`)
  }
  const { state } = settled
  const isVipNow = isVip(state, state.lastSimulatedAt)
  if (isVipNow !== wasVip) {
    await deps.journal.append(tx, state, [
      isVipNow ? vipStartedRecord(state.lastSimulatedAt) : vipEndedRecord(state.lastSimulatedAt),
    ])
  }
}
