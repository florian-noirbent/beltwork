import type { DailyGift } from '@beltwork/contracts'
import { dailyGiftPeriod, drawDailyGift } from '@beltwork/domain'
import { eq } from 'drizzle-orm'
import { resolveResourceDisplayName } from '../application/catalog-names.js'
import type { Database, Tx } from '../db/client.js'
import { dailyGifts } from '../db/schema.js'
import { ApiError } from '../errors/api-error.js'
import type { AppServices } from '../types/api.js'
import { readReachedObjectiveIds } from './objectives.service.js'
import { grantToStation } from './station-grant.service.js'

type Received = NonNullable<DailyGift['received']>
type LastGift = Received & { claimedAt: Date }

/** `null` until the player has unlocked it. */
export async function readDailyGift(
  services: AppServices,
  playerId: string,
): Promise<DailyGift | null> {
  if (!(await isUnlocked(services, playerId))) {
    return null
  }
  return toDailyGift(services, services.clock.now(), await readLastGift(services.db, playerId))
}

/** The station lock makes two calls take turns, so the second one finds the gift of the first. */
export async function claimDailyGift(services: AppServices, playerId: string): Promise<DailyGift> {
  if (!(await isUnlocked(services, playerId))) {
    throw new ApiError('daily_gift_locked')
  }
  return services.stationTransactions.run(async (tx) => {
    const stationId = await services.stationRepository.findStationIdOfPlayer(tx, playerId)
    if (stationId === null) {
      throw new Error(`the player ${playerId} has no station for the daily gift`)
    }
    await services.stationTransactions.lockStation(tx, stationId)
    const now = services.clock.now()
    const current = toDailyGift(services, now, await readLastGift(tx, playerId))
    return current.received !== null
      ? current
      : toDailyGift(services, now, await grantGift(services, tx, { playerId, stationId, now }))
  })
}

async function grantGift(
  services: AppServices,
  tx: Tx,
  { playerId, stationId, now }: { playerId: string; stationId: string; now: Date },
): Promise<LastGift> {
  const { catalog } = services
  const drawn = drawDailyGift(
    catalog.config.shop.daily_gift,
    new Map(catalog.config.resources.resources.map((row) => [row.id, row.base_value_credits])),
    Math.random,
  )
  const gift: Received =
    drawn.kind === 'credits'
      ? { credits: drawn.amount, resources: [] }
      : { credits: 0, resources: [{ resource_key: drawn.resourceId, amount: drawn.amount }] }
  const what =
    drawn.kind === 'credits'
      ? `${drawn.amount.toLocaleString('en-US')} credits`
      : `${resolveResourceDisplayName(catalog, drawn.resourceId)} x${drawn.amount}`

  const row: LastGift = { claimedAt: now, ...gift }
  await tx
    .insert(dailyGifts)
    .values({ playerId, ...row })
    .onConflictDoUpdate({ target: dailyGifts.playerId, set: row })
  await grantToStation(services, tx, {
    stationId,
    at: now,
    ...gift,
    ledgerKind: 'daily_gift',
    journal: {
      eventType: 'shop.gift.received.v1',
      importance: 'info',
      description: `Daily gift received: ${what}.`,
      metadata: {},
    },
  })
  return row
}

async function isUnlocked(services: AppServices, playerId: string): Promise<boolean> {
  const { unlock_objective_id: objectiveId } = services.catalog.config.shop.daily_gift
  return (await readReachedObjectiveIds(services, playerId, [objectiveId])).has(objectiveId)
}

async function readLastGift(db: Database | Tx, playerId: string): Promise<LastGift | null> {
  const [last] = await db.select().from(dailyGifts).where(eq(dailyGifts.playerId, playerId))
  return last ?? null
}

function toDailyGift(
  services: Pick<AppServices, 'catalog'>,
  now: Date,
  last: LastGift | null,
): DailyGift {
  const { min_value_credits, max_value_credits, reset_hour_utc } =
    services.catalog.config.shop.daily_gift
  const period = dailyGiftPeriod(now.getTime(), reset_hour_utc)
  return {
    min_value_credits,
    max_value_credits,
    resets_at: new Date(period.endsAt).toISOString(),
    is_first: last === null,
    received:
      last !== null && last.claimedAt.getTime() >= period.startsAt
        ? { credits: last.credits, resources: last.resources }
        : null,
  }
}
