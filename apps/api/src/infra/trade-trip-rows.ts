import {
  isDeliveryTrip,
  isDeliveryTripLine,
  isHelpTrip,
  tradeTripCommitCredits,
  tradeTripTransitCredits,
  type DeliveryTrip,
  type DeliveryTripLine,
  type HelpTripLine,
  type HubTradeTripLine,
  type LedgerMovement,
  type TradeTrip,
} from '@beltwork/domain'
import type { PlayerAccounts } from '../application/ports/ledger.js'
import { tradeTripLines, tradeTrips } from '../db/schema.js'

export type StoredTradeTrip = Pick<
  typeof tradeTrips.$inferSelect,
  | 'id'
  | 'hubId'
  | 'contractWeekId'
  | 'helpRequestId'
  | 'meetX'
  | 'meetY'
  | 'phase'
  | 'launchedAt'
  | 'arriveAt'
  | 'returnAt'
>

export type StoredTradeTripLine = Pick<
  typeof tradeTripLines.$inferSelect,
  'resourceId' | 'side' | 'contractId' | 'quantity' | 'totalCredits' | 'commissionCredits'
>

export const STORED_TRIP_COLUMNS = {
  id: tradeTrips.id,
  hubId: tradeTrips.hubId,
  contractWeekId: tradeTrips.contractWeekId,
  helpRequestId: tradeTrips.helpRequestId,
  meetX: tradeTrips.meetX,
  meetY: tradeTrips.meetY,
  phase: tradeTrips.phase,
  launchedAt: tradeTrips.launchedAt,
  arriveAt: tradeTrips.arriveAt,
  returnAt: tradeTrips.returnAt,
}

export const STORED_TRIP_LINE_COLUMNS = {
  resourceId: tradeTripLines.resourceId,
  side: tradeTripLines.side,
  contractId: tradeTripLines.contractId,
  quantity: tradeTripLines.quantity,
  totalCredits: tradeTripLines.totalCredits,
  commissionCredits: tradeTripLines.commissionCredits,
}

/** The checks of the table keep exactly one of a hub, a contract week and a help request. */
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
  if (row.meetX === null || row.meetY === null) {
    throw new Error(`trade trip ${row.id} has neither a hub nor a meeting point`)
  }
  const meetingPoint = { x: row.meetX, y: row.meetY }
  if (row.helpRequestId !== null) {
    return {
      ...times,
      destination: 'station',
      helpRequestId: row.helpRequestId,
      meetingPoint,
      lines: lines.map((line) => helpTripLineFromRow(row.id, line)),
    }
  }
  if (row.contractWeekId === null) {
    throw new Error(`trade trip ${row.id} has neither a contract week nor a help request`)
  }
  return {
    ...times,
    destination: 'cycler',
    contractWeekId: row.contractWeekId,
    meetingPoint,
    lines: lines.map((line) => deliveryTripLineFromRow(row.id, line)),
  }
}

function hubTripLineFromRow(tripId: string, line: StoredTradeTripLine): HubTradeTripLine {
  if (line.side === 'deliver' || line.side === 'help') {
    throw new Error(`trade trip ${tripId} to a hub has a ${line.side} line of ${line.resourceId}`)
  }
  return {
    resourceId: line.resourceId,
    side: line.side,
    quantity: line.quantity,
    totalCredits: line.totalCredits,
    commissionCredits: line.commissionCredits,
  }
}

function helpTripLineFromRow(tripId: string, line: StoredTradeTripLine): HelpTripLine {
  if (line.side !== 'help') {
    throw new Error(`help trip ${tripId} has a ${line.side} line of ${line.resourceId}`)
  }
  return {
    side: 'help',
    resourceId: line.resourceId,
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

export function tradeTripRowValues(trip: TradeTrip) {
  return {
    id: trip.id,
    hubId: trip.destination === 'hub' ? trip.hubId : null,
    contractWeekId: isDeliveryTrip(trip) ? trip.contractWeekId : null,
    helpRequestId: isHelpTrip(trip) ? trip.helpRequestId : null,
    meetX: trip.destination === 'hub' ? null : trip.meetingPoint.x,
    meetY: trip.destination === 'hub' ? null : trip.meetingPoint.y,
    phase: trip.phase,
    launchedAt: new Date(trip.launchedAt),
    arriveAt: new Date(trip.arriveAt),
    returnAt: new Date(trip.returnAt),
  }
}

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

/** Compares the values fixed at the commit, with the lines by resource, whatever their order. */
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

/** As one comparable string. */
function tradeTripDestinationKey(trip: TradeTrip): string {
  switch (trip.destination) {
    case 'hub':
      return `hub:${trip.hubId}`
    case 'cycler':
      return `cycler:${trip.contractWeekId}:${trip.meetingPoint.x}:${trip.meetingPoint.y}`
    case 'station':
      return `station:${trip.helpRequestId}:${trip.meetingPoint.x}:${trip.meetingPoint.y}`
  }
}

export interface TransitRelease {
  readonly tripId: string
  /** At least 1. */
  readonly credits: number
  readonly effectiveAt: number
}

/**
 * One release for each trip that was `outbound` when loaded and is no longer, in the order of their
 * instants and then of their ids.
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

interface TradeTripCommitAccounts {
  readonly hub: string
  readonly wallet: string
  readonly transit: string
}

/**
 * The movements of a trip commit, from its lines alone (ADR-0009, section 6). A movement of zero
 * credits is left out.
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
 * One `contract_reward` per line, from the account of the hub that issued its contract (ADR-0011,
 * section 10).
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
