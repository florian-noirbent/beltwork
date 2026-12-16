import {
  tradeTripTransitCredits,
  type HubTradeTripLine,
  type TradeTripPhase,
} from '@beltwork/domain'
import { and, eq } from 'drizzle-orm'
import type { FastifyInstance } from 'fastify'
import { randomUUID } from 'node:crypto'
import { db } from '../db/client.js'
import { withStationLock } from '../db/row-locks.js'
import { accounts, hubs, stations, tradeTripLines, tradeTrips } from '../db/schema.js'
import { DrizzleLedger } from '../infra/ledger.js'
import { tradeTripCommitMovements } from '../infra/trade-trip-rows.js'
import { getSessionCookiePair } from './sessionCookie.js'
import {
  insertBuilding,
  readTestStationId,
  setStationInventory,
  TEST_STORAGE_SLOT,
} from './stationFixtures.js'

const ledger = new DrizzleLedger()

/** A trade trip to insert, as the trip commit of roadmap item `P6-05` writes it. */
export type TestTradeTrip = {
  readonly stationId: string
  /** Owner of the station, whose accounts the commit's ledger transaction moves. */
  readonly playerId: string
  readonly hubId: string
  /** Commit instant, in whole milliseconds since the epoch. */
  readonly launchedAt: number
  /** Duration of one leg. */
  readonly legMs: number
  readonly lines: readonly HubTradeTripLine[]
  /**
   * Defaults to `outbound`. A trip in a later phase has had its release posted as well, as the
   * settle at its arrival would have.
   */
  readonly phase?: TradeTripPhase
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
 * lock, in the way the trip commit of roadmap item `P6-05` does: it stands in for that commit in
 * tests that need a trip in a given phase without the hub. A trip that is past `outbound` also gets the `transit_release` of its arrival. It moves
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

/** A guest who can trade: their session, station and position. */
export type TestTrader = {
  readonly cookie: string
  readonly playerId: string
  readonly stationId: string
  readonly position: { readonly x: number; readonly y: number }
}

/**
 * Starts a guest session, creates its station with `GET /v1/station`, places a built Trade Dock
 * and storage on it and sets its inventory: a player who can send a trip at once.
 *
 * @param app The test server.
 * @param options The Trade Dock level (default 1), the storage level (default 5, 220 m3) and the
 *   amounts to set in the inventory, beside the starting kit.
 * @returns The trader.
 */
export async function joinTrader(
  app: FastifyInstance,
  options: {
    readonly tradeDockLevel?: number
    readonly storageLevel?: number
    readonly inventory?: Readonly<Record<string, number>>
  } = {},
): Promise<TestTrader> {
  const startNow = await app.inject({ method: 'POST', url: '/v1/session/start-now' })
  const cookie = getSessionCookiePair(startNow.headers['set-cookie'])
  const stationId = await readTestStationId(app, cookie)
  const [station] = await db
    .select({ playerId: stations.playerId, x: stations.x, y: stations.y })
    .from(stations)
    .where(eq(stations.id, stationId))
  if (!station) {
    throw new Error(`station ${stationId} not found`)
  }
  await insertBuilding(stationId, 'storage', TEST_STORAGE_SLOT, options.storageLevel ?? 5)
  await insertBuilding(stationId, 'trade_dock', TEST_TRADE_DOCK_SLOT, options.tradeDockLevel ?? 1)
  await setStationInventory(stationId, options.inventory ?? {})
  return {
    cookie,
    playerId: station.playerId,
    stationId,
    position: { x: station.x, y: station.y },
  }
}

/** The slot of the Trade Dock that {@link joinTrader} places, free beside the storage. */
export const TEST_TRADE_DOCK_SLOT = 4
