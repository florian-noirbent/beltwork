import {
  isDeliveryTrip,
  isDeliveryTripLine,
  tradeTripCommitCredits,
  tradeTripTransitCredits,
  type DeliveryTrip,
  type DeliveryTripLine,
  type HubTradeTripLine,
  type LedgerMovement,
  type TradeTrip,
} from '@beltwork/domain'
import type { PlayerAccounts } from '../application/ports/ledger.js'
import { tradeTripLines, tradeTrips } from '../db/schema.js'

/** The columns of a `trade_trips` row that the station aggregate holds. */
export type StoredTradeTrip = Pick<
  typeof tradeTrips.$inferSelect,
  | 'id'
  | 'hubId'
  | 'contractWeekId'
  | 'meetX'
  | 'meetY'
  | 'phase'
  | 'launchedAt'
  | 'arriveAt'
  | 'returnAt'
>

/** The columns of a `trade_trip_lines` row that the station aggregate holds. */
export type StoredTradeTripLine = Pick<
  typeof tradeTripLines.$inferSelect,
  'resourceId' | 'side' | 'contractId' | 'quantity' | 'totalCredits' | 'commissionCredits'
>

/** The columns of `trade_trips` that {@link StoredTradeTrip} holds, for a `select`. */
export const STORED_TRIP_COLUMNS = {
  id: tradeTrips.id,
  hubId: tradeTrips.hubId,
  contractWeekId: tradeTrips.contractWeekId,
  meetX: tradeTrips.meetX,
  meetY: tradeTrips.meetY,
  phase: tradeTrips.phase,
  launchedAt: tradeTrips.launchedAt,
  arriveAt: tradeTrips.arriveAt,
  returnAt: tradeTrips.returnAt,
}

/** The columns of `trade_trip_lines` that {@link StoredTradeTripLine} holds, for a `select`. */
export const STORED_TRIP_LINE_COLUMNS = {
  resourceId: tradeTripLines.resourceId,
  side: tradeTripLines.side,
  contractId: tradeTripLines.contractId,
  quantity: tradeTripLines.quantity,
  totalCredits: tradeTripLines.totalCredits,
  commissionCredits: tradeTripLines.commissionCredits,
}

/**
 * Turns a `trade_trips` row and its lines into a trip of the station aggregate: a trip to a hub
 * when the row names a hub, a delivery trip when it names a contract week. The check constraints
 * of the table keep exactly one of the two, and a meeting point with every contract week.
 *
 * @param row Stored trip.
 * @param lines Its stored lines.
 * @returns The trip, its instants in whole milliseconds.
 * @throws Error when the row names no destination, a delivery trip has no meeting point, or a line
 *   does not belong to a trip of its destination; `assertStationState` checks the rest.
 */
export function tradeTripFromRows(
  row: StoredTradeTrip,
  lines: readonly StoredTradeTripLine[],
): TradeTrip {
  const times = {
    id: row.id,
    phase: row.phase,
    launchedAt: row.launchedAt.getTime(),
    arriveAt: row.arriveAt.getTime(),
    returnAt: row.returnAt.getTime(),
  }
  if (row.hubId !== null) {
    return {
      ...times,
      destination: 'hub',
      hubId: row.hubId,
      lines: lines.map((line) => hubTripLineFromRow(row.id, line)),
    }
  }
  if (row.contractWeekId === null || row.meetX === null || row.meetY === null) {
    throw new Error(
      `trade trip ${row.id} has neither a hub nor a contract week with a meeting point`,
    )
  }
  return {
    ...times,
    destination: 'cycler',
    contractWeekId: row.contractWeekId,
    meetingPoint: { x: row.meetX, y: row.meetY },
    lines: lines.map((line) => deliveryTripLineFromRow(row.id, line)),
  }
}

function hubTripLineFromRow(tripId: string, line: StoredTradeTripLine): HubTradeTripLine {
  if (line.side === 'deliver') {
    throw new Error(`trade trip ${tripId} to a hub has a delivery line of ${line.resourceId}`)
  }
  return {
    resourceId: line.resourceId,
    side: line.side,
    quantity: line.quantity,
    totalCredits: line.totalCredits,
    commissionCredits: line.commissionCredits,
  }
}

function deliveryTripLineFromRow(tripId: string, line: StoredTradeTripLine): DeliveryTripLine {
  if (line.side !== 'deliver' || line.contractId === null) {
    throw new Error(
      `delivery trip ${tripId} has a ${line.side} line of ${line.resourceId}, not a delivery to a contract`,
    )
  }
  return {
    side: 'deliver',
    contractId: line.contractId,
    resourceId: line.resourceId,
    quantity: line.quantity,
    totalCredits: line.totalCredits,
    commissionCredits: line.commissionCredits,
  }
}

/**
 * The columns of the `trade_trips` row of a committed trip, beside its station and timestamps.
 *
 * @param trip The trip.
 * @returns Its destination, meeting point, phase and instants.
 */
export function tradeTripRowValues(trip: TradeTrip) {
  return {
    id: trip.id,
    hubId: isDeliveryTrip(trip) ? null : trip.hubId,
    contractWeekId: isDeliveryTrip(trip) ? trip.contractWeekId : null,
    meetX: isDeliveryTrip(trip) ? trip.meetingPoint.x : null,
    meetY: isDeliveryTrip(trip) ? trip.meetingPoint.y : null,
    phase: trip.phase,
    launchedAt: new Date(trip.launchedAt),
    arriveAt: new Date(trip.arriveAt),
    returnAt: new Date(trip.returnAt),
  }
}

/**
 * The `trade_trip_lines` rows of a committed trip.
 *
 * @param trip The trip.
 * @returns One row per line, with the contract of a delivery line and the trip's contract week,
 *   which the composite foreign keys of the table check against the trip and the contract.
 */
export function tradeTripLineRowValues(trip: TradeTrip) {
  const contractWeekId = isDeliveryTrip(trip) ? trip.contractWeekId : null
  return trip.lines.map((line) => ({
    tripId: trip.id,
    resourceId: line.resourceId,
    side: line.side,
    contractId: isDeliveryTripLine(line) ? line.contractId : null,
    contractWeekId: isDeliveryTripLine(line) ? contractWeekId : null,
    quantity: line.quantity,
    totalCredits: line.totalCredits,
    commissionCredits: line.commissionCredits,
  }))
}

/**
 * Whether two trips with the same id store the same values apart from their phase: the values
 * fixed at commit. The lines are compared by resource, whatever their order.
 *
 * @param before Trip as loaded.
 * @param after Trip to store.
 * @returns `true` when the destination, the meeting point, the instants and every line are equal.
 */
export function tradeTripCommitEqual(before: TradeTrip, after: TradeTrip): boolean {
  if (
    tradeTripDestinationKey(before) !== tradeTripDestinationKey(after) ||
    before.launchedAt !== after.launchedAt ||
    before.arriveAt !== after.arriveAt ||
    before.returnAt !== after.returnAt ||
    before.lines.length !== after.lines.length
  ) {
    return false
  }
  const afterLines = new Map(
    tradeTripLineRowValues(after).map((line) => [line.resourceId, line] as const),
  )
  return tradeTripLineRowValues(before).every((line) => {
    const other = afterLines.get(line.resourceId)
    return (
      other !== undefined &&
      other.side === line.side &&
      other.contractId === line.contractId &&
      other.quantity === line.quantity &&
      other.totalCredits === line.totalCredits &&
      other.commissionCredits === line.commissionCredits
    )
  })
}

/** The destination of a trip and its meeting point, as one comparable string. */
function tradeTripDestinationKey(trip: TradeTrip): string {
  return isDeliveryTrip(trip)
    ? `cycler:${trip.contractWeekId}:${trip.meetingPoint.x}:${trip.meetingPoint.y}`
    : `hub:${trip.hubId}`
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
  lines: readonly HubTradeTripLine[],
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

/**
 * The movements of the ledger transaction of a delivery commit (ADR-0011, sections 7 and 10): one
 * `contract_reward` per line of at least one credit, of the line's reward, from the contract
 * account of the hub that issued its contract to the player's transit account, in the order of
 * the lines. A trip with deliveries for both issuers posts from two contract accounts in one
 * transaction.
 *
 * @example
 * // ADR-0011, section 14: 30 000 from the Mars contract account, 12 000 from the Moon one.
 * deliveryTripCommitMovements(trip, contractAccounts, transit)
 *
 * @param trip The delivery trip.
 * @param contractAccounts The paying account of each contract of the trip, by contract id
 *   (`Ledger.findContractAccountIds`).
 * @param transitAccountId The player's transit account.
 * @returns The movements, each of at least one credit.
 * @throws Error when a contract of the trip has no paying account.
 */
export function deliveryTripCommitMovements(
  trip: DeliveryTrip,
  contractAccounts: ReadonlyMap<string, string>,
  transitAccountId: string,
): LedgerMovement[] {
  return trip.lines
    .filter((line) => line.totalCredits > 0)
    .map((line) => {
      const fromAccountId = contractAccounts.get(line.contractId)
      if (fromAccountId === undefined) {
        throw new Error(
          `cannot commit delivery trip ${trip.id}: contract ${line.contractId} has no paying account`,
        )
      }
      return {
        kind: 'contract_reward',
        fromAccountId,
        toAccountId: transitAccountId,
        amount: line.totalCredits,
      }
    })
}
