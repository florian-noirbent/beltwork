import {
  tradeTripTransitCredits,
  type LedgerMovement,
  type TradeTripLine,
  type TradeTripPhase,
} from '@beltwork/domain'
import { and, eq } from 'drizzle-orm'
import { randomUUID } from 'node:crypto'
import { db } from '../db/client.js'
import { withStationLock } from '../db/row-locks.js'
import { accounts, hubs, tradeTripLines, tradeTrips } from '../db/schema.js'
import { DrizzleLedger } from '../infra/ledger.js'

const ledger = new DrizzleLedger()

/** A trade trip to insert, as the trip commit of roadmap item `P6-05` will write it. */
export type TestTradeTrip = {
  readonly stationId: string
  /** Owner of the station, whose accounts the commit's ledger transaction moves. */
  readonly playerId: string
  readonly hubId: string
  /** Commit instant, in whole milliseconds since the epoch. */
  readonly launchedAt: number
  /** Duration of one leg. */
  readonly legMs: number
  readonly lines: readonly TradeTripLine[]
  /**
   * Defaults to `outbound`. A trip in a later phase has had its release posted as well, as the
   * settle at its arrival would have.
   */
  readonly phase?: TradeTripPhase
}

/**
 * The movements of the ledger transaction of a trip commit (ADR-0009, section 6), in its order and
 * only for the lines the trip has: `hub_sale` of the gross proceeds from the hub to transit,
 * `commission` from transit to the hub, then the purchase cost, from transit as far as the net
 * proceeds cover it and from the wallet for the rest.
 *
 * @param lines The trip's lines.
 * @param ids The hub account and the player's two accounts.
 * @returns The movements, each of at least one credit.
 */
export function tradeTripCommitMovements(
  lines: readonly TradeTripLine[],
  ids: { readonly hub: string; readonly wallet: string; readonly transit: string },
): LedgerMovement[] {
  const sum = (side: TradeTripLine['side'], value: (line: TradeTripLine) => number) =>
    lines.filter((line) => line.side === side).reduce((total, line) => total + value(line), 0)
  const gross = sum('sale', (line) => line.totalCredits)
  const commission = sum('sale', (line) => line.commissionCredits)
  const purchase = sum('purchase', (line) => line.totalCredits)
  const fromTransit = Math.min(gross - commission, purchase)
  const movements: LedgerMovement[] = [
    { kind: 'hub_sale', fromAccountId: ids.hub, toAccountId: ids.transit, amount: gross },
    { kind: 'commission', fromAccountId: ids.transit, toAccountId: ids.hub, amount: commission },
    { kind: 'hub_purchase', fromAccountId: ids.transit, toAccountId: ids.hub, amount: fromTransit },
    {
      kind: 'hub_purchase',
      fromAccountId: ids.wallet,
      toAccountId: ids.hub,
      amount: purchase - fromTransit,
    },
  ]
  return movements.filter((movement) => movement.amount > 0)
}

/**
 * Creates a hub row with its `hub` account and no commodity, for tests that need a trip
 * destination without the hub config.
 *
 * @returns The hub id.
 */
export async function insertTestHub(): Promise<string> {
  const hubId = `trip_test_hub_${randomUUID()}`
  await db.insert(hubs).values({ id: hubId })
  await db.insert(accounts).values({ kind: 'hub', hubId })
  return hubId
}

/**
 * Inserts a committed trade trip and posts its commit's ledger transaction, under the station
 * lock, in the way the trip commit of roadmap item `P6-05` will: it stands in for that commit in
 * tests. A trip that is past `outbound` also gets the `transit_release` of its arrival. It moves
 * no goods and no hub stock, and it does not move the station's wake row, so the station sees the
 * trip from its next settle on.
 *
 * @param trip The trip.
 * @returns The trip id.
 * @throws Error when the hub has no account or the player has no accounts.
 */
export async function insertCommittedTradeTrip(trip: TestTradeTrip): Promise<string> {
  return db.transaction(async (tx) => {
    await withStationLock(tx, trip.stationId)
    const [hubAccount] = await tx
      .select({ id: accounts.id })
      .from(accounts)
      .where(and(eq(accounts.hubId, trip.hubId), eq(accounts.kind, 'hub')))
    const playerAccounts = await ledger.findPlayerAccounts(tx, trip.playerId)
    if (!hubAccount || !playerAccounts) {
      throw new Error(`hub ${trip.hubId} or player ${trip.playerId} has no account`)
    }

    const [row] = await tx
      .insert(tradeTrips)
      .values({
        stationId: trip.stationId,
        hubId: trip.hubId,
        phase: trip.phase ?? 'outbound',
        launchedAt: new Date(trip.launchedAt),
        arriveAt: new Date(trip.launchedAt + trip.legMs),
        returnAt: new Date(trip.launchedAt + 2 * trip.legMs),
      })
      .returning({ id: tradeTrips.id })
    if (!row) {
      throw new Error('no trade trip inserted')
    }
    await tx.insert(tradeTripLines).values(trip.lines.map((line) => ({ tripId: row.id, ...line })))

    const movements = tradeTripCommitMovements(trip.lines, {
      hub: hubAccount.id,
      wallet: playerAccounts.wallet.id,
      transit: playerAccounts.transit.id,
    })
    if (movements.length > 0) {
      await ledger.post(tx, { effectiveAt: new Date(trip.launchedAt), movements })
    }
    const released = tradeTripTransitCredits(trip.lines)
    if ((trip.phase ?? 'outbound') !== 'outbound' && released > 0) {
      await ledger.post(tx, {
        effectiveAt: new Date(trip.launchedAt + trip.legMs),
        movements: [
          {
            kind: 'transit_release',
            fromAccountId: playerAccounts.transit.id,
            toAccountId: playerAccounts.wallet.id,
            amount: released,
          },
        ],
      })
    }
    return row.id
  })
}
