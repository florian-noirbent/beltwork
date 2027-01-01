import {
  isDeliveryTrip,
  isHelpTrip,
  type LedgerMovement,
  type StationState,
  type TradeTrip,
} from '@beltwork/domain'
import { and, asc, eq, inArray, ne } from 'drizzle-orm'
import type { Ledger, PlayerAccounts } from '../application/ports/ledger.js'
import type { Tx } from '../db/client.js'
import { tradeTripLines, tradeTrips } from '../db/schema.js'
import type { TripCreditMoves } from './station-successor.js'
import {
  deliveryTripCommitMovements,
  STORED_TRIP_COLUMNS,
  STORED_TRIP_LINE_COLUMNS,
  tradeTripCommitMovements,
  tradeTripFromRows,
  tradeTripLineRowValues,
  tradeTripRowValues,
  transitReleaseMovement,
  type StoredTradeTripLine,
} from './trade-trip-rows.js'

/** Reads the trips of a station that are not completed, in launch order. */
export async function loadActiveTrips(tx: Tx, stationId: string): Promise<TradeTrip[]> {
  const tripRows = await tx
    .select(STORED_TRIP_COLUMNS)
    .from(tradeTrips)
    .where(and(eq(tradeTrips.stationId, stationId), ne(tradeTrips.phase, 'completed')))
    .orderBy(asc(tradeTrips.launchedAt), asc(tradeTrips.id))
  if (tripRows.length === 0) {
    return []
  }

  const lineRows = await tx
    .select({ tripId: tradeTripLines.tripId, ...STORED_TRIP_LINE_COLUMNS })
    .from(tradeTripLines)
    .where(
      inArray(
        tradeTripLines.tripId,
        tripRows.map((row) => row.id),
      ),
    )
    .orderBy(asc(tradeTripLines.tripId), asc(tradeTripLines.resourceId))
  const linesByTrip = new Map<string, StoredTradeTripLine[]>()
  for (const { tripId, ...line } of lineRows) {
    linesByTrip.set(tripId, [...(linesByTrip.get(tripId) ?? []), line])
  }
  return tripRows.map((row) => tradeTripFromRows(row, linesByTrip.get(row.id) ?? []))
}

/**
 * Writes the trips that moved a phase, inserts those a commit added, then posts the credits of
 * both to the ledger.
 */
export async function saveTrips(
  tx: Tx,
  ledger: Ledger<Tx>,
  loaded: StationState,
  next: StationState,
  moves: TripCreditMoves,
  writtenAt: Date,
): Promise<void> {
  await saveTripPhases(tx, loaded, next, writtenAt)
  await insertCommittedTrips(tx, next.id, moves.commits, writtenAt)
  await postCredits(tx, ledger, next.playerId, moves)
}

async function saveTripPhases(
  tx: Tx,
  loaded: StationState,
  next: StationState,
  writtenAt: Date,
): Promise<void> {
  const loadedPhases = new Map(loaded.tradeTrips.map((trip) => [trip.id, trip.phase]))
  for (const trip of next.tradeTrips) {
    const loadedPhase = loadedPhases.get(trip.id)
    if (loadedPhase !== undefined && loadedPhase !== trip.phase) {
      await tx
        .update(tradeTrips)
        .set({ phase: trip.phase, updatedAt: writtenAt })
        .where(and(eq(tradeTrips.id, trip.id), eq(tradeTrips.stationId, next.id)))
    }
  }
}

async function insertCommittedTrips(
  tx: Tx,
  stationId: string,
  trips: readonly TradeTrip[],
  writtenAt: Date,
): Promise<void> {
  if (trips.length === 0) {
    return
  }
  await tx.insert(tradeTrips).values(
    trips.map((trip) => ({
      ...tradeTripRowValues(trip),
      stationId,
      createdAt: writtenAt,
      updatedAt: writtenAt,
    })),
  )
  await tx.insert(tradeTripLines).values(trips.flatMap(tradeTripLineRowValues))
}

/**
 * Posts the releases dated at each trip's arrival, then the commits dated at their launch. The
 * releases come first: a commit may spend in the wallet what they released.
 */
async function postCredits(
  tx: Tx,
  ledger: Ledger<Tx>,
  playerId: string,
  { releases, commits }: TripCreditMoves,
): Promise<void> {
  if (releases.length === 0 && commits.length === 0) {
    return
  }
  const accounts = await ledger.findPlayerAccounts(tx, playerId)
  if (accounts === null) {
    throw new Error(`cannot post the trade credits of player ${playerId}, who has no accounts`)
  }
  for (const release of releases) {
    await ledger.post(tx, {
      effectiveAt: new Date(release.effectiveAt),
      movements: [transitReleaseMovement(release, accounts)],
    })
  }
  for (const trip of commits) {
    const movements = await commitMovements(tx, ledger, trip, accounts)
    if (movements.length > 0) {
      await ledger.post(tx, { effectiveAt: new Date(trip.launchedAt), movements })
    }
  }
}

async function commitMovements(
  tx: Tx,
  ledger: Ledger<Tx>,
  trip: TradeTrip,
  accounts: PlayerAccounts,
): Promise<LedgerMovement[]> {
  if (isDeliveryTrip(trip)) {
    const contractAccounts = await ledger.findContractAccountIds(
      tx,
      trip.lines.map((line) => line.contractId),
    )
    return deliveryTripCommitMovements(trip, contractAccounts, accounts.transit.id)
  }
  if (isHelpTrip(trip)) {
    return []
  }
  const hub = await ledger.findHubAccountId(tx, trip.hubId)
  if (hub === null) {
    throw new Error(`cannot commit trade trip ${trip.id}: hub ${trip.hubId} has no account`)
  }
  return tradeTripCommitMovements(trip.lines, {
    hub,
    wallet: accounts.wallet.id,
    transit: accounts.transit.id,
  })
}
