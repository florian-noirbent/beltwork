import { isVip } from '@beltwork/domain'
import { and, desc, eq } from 'drizzle-orm'
import type { SubscriptionState } from '../application/ports/payments.js'
import { settleStation } from '../application/settle-station.js'
import { vipEndedRecord, vipStartedRecord } from '../application/vip-journal.js'
import type { Database, Tx } from '../db/client.js'
import { purchases, vipSubscriptions } from '../db/schema.js'
import type { AppServices } from '../types/api.js'
import { askProvider } from './payment-provider.js'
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
    await refreshVipSubscription(services, subscriptionId)
  }
}

/**
 * Stores what the provider says of a subscription now, and the VIP time it gives. An answer is
 * dropped and asked again when another one was stored meanwhile, so an old one never wins.
 * A subscription that must not charge again ends first.
 */
export async function refreshVipSubscription(
  services: AppServices,
  subscriptionId: string,
): Promise<void> {
  for (let attempt = 0; attempt < MAX_REFRESH_ATTEMPTS; attempt += 1) {
    const stored = await findSubscription(services.db, subscriptionId)
    const current = await askProvider(services, (payments) =>
      payments.readSubscription(subscriptionId),
    )
    const origin = stored ?? (await findOrigin(services, current))
    if (origin === null) {
      services.logger.warn({ subscriptionId }, 'purchase_of_subscription_not_found')
      return
    }
    if (current.status !== 'ended' && (origin.playerId === null || isRefunded(current))) {
      if (origin.playerId === null) {
        services.logger.error({ subscriptionId }, 'subscription_without_player_ended')
      } else {
        services.logger.info({ subscriptionId }, 'refunded_subscription_ended')
      }
      await askProvider(services, (payments) => payments.endSubscription(subscriptionId))
      continue
    }
    if (await storeSubscription(services, origin, stored?.revision ?? null, current)) {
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
  { purchaseId }: SubscriptionState,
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
  { playerId, purchaseId }: Origin,
  revision: number | null,
  current: SubscriptionState,
): Promise<boolean> {
  const now = services.clock.now()
  const { subscriptionId, customerId, paymentId, status, paidUntil } = current
  const values = { customerId, paymentId, status, paidUntil, updatedAt: now }

  return services.stationTransactions.run(async (tx) => {
    const stationId =
      playerId === null
        ? null
        : await services.stationRepository.findStationIdOfPlayer(tx, playerId)
    if (stationId !== null) {
      await services.stationTransactions.lockStation(tx, stationId)
    }
    const written =
      revision === null
        ? await tx
            .insert(vipSubscriptions)
            .values({ ...values, playerId, purchaseId, subscriptionId, createdAt: now })
            .onConflictDoNothing()
            .returning({ id: vipSubscriptions.id })
        : await tx
            .update(vipSubscriptions)
            .set({ ...values, revision: revision + 1 })
            .where(
              and(
                eq(vipSubscriptions.subscriptionId, subscriptionId),
                eq(vipSubscriptions.revision, revision),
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
