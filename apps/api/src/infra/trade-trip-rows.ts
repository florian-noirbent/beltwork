import {
  tradeTripCommitCredits,
  tradeTripTransitCredits,
  type LedgerMovement,
  type TradeTrip,
  type TradeTripLine,
} from '@beltwork/domain'
import type { PlayerAccounts } from '../application/ports/ledger.js'
import type { tradeTripLines, tradeTrips } from '../db/schema.js'

/** The columns of a `trade_trips` row that the station aggregate holds. */
export type StoredTradeTrip = Pick<
  typeof tradeTrips.$inferSelect,
  'id' | 'hubId' | 'phase' | 'launchedAt' | 'arriveAt' | 'returnAt'
>

/** The columns of a `trade_trip_lines` row that the station aggregate holds. */
export type StoredTradeTripLine = Pick<
  typeof tradeTripLines.$inferSelect,
  'resourceId' | 'side' | 'quantity' | 'totalCredits' | 'commissionCredits'
>

/**
 * Turns a `trade_trips` row and its lines into a trip of the station aggregate.
 *
 * @param row Stored trip.
 * @param lines Its stored lines.
 * @returns The trip, its instants in whole milliseconds.
 */
export function tradeTripFromRows(
  row: StoredTradeTrip,
  lines: readonly StoredTradeTripLine[],
): TradeTrip {
  return {
    id: row.id,
    hubId: row.hubId,
    phase: row.phase,
    launchedAt: row.launchedAt.getTime(),
    arriveAt: row.arriveAt.getTime(),
    returnAt: row.returnAt.getTime(),
    lines: lines.map((line): TradeTripLine => ({
      resourceId: line.resourceId,
      side: line.side,
      quantity: line.quantity,
      totalCredits: line.totalCredits,
      commissionCredits: line.commissionCredits,
    })),
  }
}

/**
 * Whether two trips with the same id store the same values apart from their phase: the values
 * fixed at commit. The lines are compared by resource, whatever their order.
 *
 * @param before Trip as loaded.
 * @param after Trip to store.
 * @returns `true` when the hub, the instants and every line are equal.
 */
export function tradeTripCommitEqual(before: TradeTrip, after: TradeTrip): boolean {
  if (
    before.hubId !== after.hubId ||
    before.launchedAt !== after.launchedAt ||
    before.arriveAt !== after.arriveAt ||
    before.returnAt !== after.returnAt ||
    before.lines.length !== after.lines.length
  ) {
    return false
  }
  const afterLines = new Map(after.lines.map((line) => [line.resourceId, line]))
  return before.lines.every((line) => {
    const other = afterLines.get(line.resourceId)
    return (
      other !== undefined &&
      other.side === line.side &&
      other.quantity === line.quantity &&
      other.totalCredits === line.totalCredits &&
      other.commissionCredits === line.commissionCredits
    )
  })
}

/** One `transit_release` that a save posts: the trip, its amount and the instant it is dated at. */
export interface TransitRelease {
  readonly tripId: string
  /** Whole credits, at least 1. */
  readonly credits: number
  /** The trip's `arriveAt`, in whole milliseconds since the epoch. */
  readonly effectiveAt: number
}

/**
 * The releases that the simulation applied between two states of one station: one for each trip
 * that was `outbound` when loaded and is no longer, with what it left in transit, in the order of
 * their instants and then of their ids. A trip that left nothing in transit releases nothing.
 *
 * @param loaded The state as loaded.
 * @param next The state to store; every trip of `loaded` is in it.
 * @returns The releases to post, each with an amount of at least 1.
 */
export function transitReleases(
  loaded: readonly TradeTrip[],
  next: ReadonlyMap<string, TradeTrip>,
): TransitRelease[] {
  return loaded
    .filter((trip) => trip.phase === 'outbound' && next.get(trip.id)?.phase !== 'outbound')
    .map((trip) => ({
      tripId: trip.id,
      credits: tradeTripTransitCredits(trip.lines),
      effectiveAt: trip.arriveAt,
    }))
    .filter((release) => release.credits > 0)
    .sort(
      (left, right) =>
        left.effectiveAt - right.effectiveAt ||
        (left.tripId < right.tripId ? -1 : left.tripId > right.tripId ? 1 : 0),
    )
}

/**
 * The movement of one release: `transit_release` from the player's transit account to their
 * wallet (ADR-0009, section 6).
 *
 * @param release The release.
 * @param accounts The player's accounts.
 * @returns The movement to post.
 */
export function transitReleaseMovement(
  release: TransitRelease,
  accounts: PlayerAccounts,
): LedgerMovement {
  return {
    kind: 'transit_release',
    fromAccountId: accounts.transit.id,
    toAccountId: accounts.wallet.id,
    amount: release.credits,
  }
}

/** The accounts that the ledger transaction of a trip commit moves credits between. */
export interface TradeTripCommitAccounts {
  /** The `hub` account of the trip's hub. */
  readonly hub: string
  readonly wallet: string
  readonly transit: string
}

/**
 * The movements of the ledger transaction of a trip commit (ADR-0009, section 6), from the trip's
 * lines alone (`tradeTripCommitCredits`), in this order and only those of at least one credit:
 * `hub_sale` of the gross proceeds from the hub to transit, `commission` from transit to the hub,
 * then `hub_purchase` of the purchase cost, from transit as far as the net proceeds cover it and
 * from the wallet for the rest.
 *
 * @example
 * // ADR-0009, section 10: hub_sale 46 332, commission 2 317, hub_purchase 21 106 from transit.
 * tradeTripCommitMovements(trip.lines, { hub, wallet, transit })
 *
 * @param lines The trip's lines.
 * @param ids The hub account and the player's two accounts.
 * @returns The movements, each of at least one credit; empty when every amount is zero.
 */
export function tradeTripCommitMovements(
  lines: readonly TradeTripLine[],
  ids: TradeTripCommitAccounts,
): LedgerMovement[] {
  const credits = tradeTripCommitCredits(lines)
  const movements: LedgerMovement[] = [
    {
      kind: 'hub_sale',
      fromAccountId: ids.hub,
      toAccountId: ids.transit,
      amount: credits.grossProceedsCredits,
    },
    {
      kind: 'commission',
      fromAccountId: ids.transit,
      toAccountId: ids.hub,
      amount: credits.commissionCredits,
    },
    {
      kind: 'hub_purchase',
      fromAccountId: ids.transit,
      toAccountId: ids.hub,
      amount: credits.purchaseFromTransitCredits,
    },
    {
      kind: 'hub_purchase',
      fromAccountId: ids.wallet,
      toAccountId: ids.hub,
      amount: credits.purchaseFromWalletCredits,
    },
  ]
  return movements.filter((movement) => movement.amount > 0)
}
