import {
  TRADE_TRIP_PHASES,
  TRIP_LINE_SIDES,
  type HubTradeTrip,
  type HubTradeTripLine,
  type StationState,
} from '@beltwork/domain'
import { sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { openPlayerWallet } from '../application/wallet.js'
import { db, pool } from '../db/client.js'
import { withStationLock } from '../db/row-locks.js'
import { tradeSideEnum, tradeTripPhaseEnum } from '../db/schema.js'
import { clearTestDatabase } from '../test/testDatabase.js'
import { insertCommittedTradeTrip, insertTestHub } from '../test/tradeTripFixtures.js'
import { DrizzleLedger } from './ledger.js'
import { DrizzleStationRepository } from './station.repository.js'

/**
 * The trade trips and the balances of the station aggregate in `DrizzleStationRepository`
 * (roadmap item P6-13): the load of the active trips and of the two balances, the save of a phase,
 * the `transit_release` it posts, and what it refuses. Trips are inserted by the test, as the trip
 * commit of P6-05 writes them.
 */

const runDbTests = process.env.RUN_DB_TESTS === '1'
const ledger = new DrizzleLedger()
const repository = new DrizzleStationRepository(ledger)

const PLAYER_ID = '00000000-0000-4000-8000-00000000a101'
const STATION_ID = '00000000-0000-4000-8000-00000000b101'
const T0 = Date.parse('2026-12-15T10:00:00.000Z')
const LEG_MS = 900_000
const STARTING_CREDITS = 10_000

/** The lines of ADR-0009, section 10: they leave 22 909 credits in transit. */
const LINES: readonly HubTradeTripLine[] = [
  {
    resourceId: 'metal_plates',
    side: 'sale',
    quantity: 100,
    totalCredits: 46_332,
    commissionCredits: 2_317,
  },
  {
    resourceId: 'water',
    side: 'purchase',
    quantity: 200,
    totalCredits: 21_106,
    commissionCredits: 0,
  },
]
const RELEASED = 22_909

/** A station of a player with a wallet of 10 000 credits, simulated up to `T0`, and a hub. */
async function seed(): Promise<{ hubId: string }> {
  await clearTestDatabase()
  await pool.query(`insert into players (id, display_name) values ($1, 'Ada')`, [PLAYER_ID])
  await pool.query(
    `insert into stations (id, player_id, x, y, last_simulated_at) values ($1, $2, 3300, 400, $3)`,
    [STATION_ID, PLAYER_ID, new Date(T0)],
  )
  await db.transaction((tx) =>
    openPlayerWallet(ledger, tx, {
      playerId: PLAYER_ID,
      startingCredits: STARTING_CREDITS,
      effectiveAt: new Date(T0),
    }),
  )
  return { hubId: await insertTestHub() }
}

async function insertTrip(
  hubId: string,
  launchedAt = T0,
  phase: 'outbound' | 'completed' = 'outbound',
): Promise<string> {
  return insertCommittedTradeTrip({
    stationId: STATION_ID,
    playerId: PLAYER_ID,
    hubId,
    launchedAt,
    legMs: LEG_MS,
    lines: LINES,
    phase,
  })
}

function loadStation(): Promise<StationState | null> {
  return db.transaction((tx) => repository.load(tx, STATION_ID))
}

/** Loads the station under its lock, saves `change(loaded)` and commits. */
async function saveChange(change: (loaded: StationState) => StationState): Promise<void> {
  await db.transaction(async (tx) => {
    await withStationLock(tx, STATION_ID)
    const loaded = await repository.load(tx, STATION_ID)
    if (!loaded) {
      throw new Error('seeded station not found')
    }
    await repository.save(tx, loaded, change(loaded))
  })
}

/** The state after the arrival of its one trip, as the simulation gives it. */
function arrived(state: StationState): StationState {
  return {
    ...state,
    lastSimulatedAt: T0 + LEG_MS,
    tradeTrips: state.tradeTrips.map((trip) => ({ ...trip, phase: 'returning' })),
    walletCredits: state.walletCredits + RELEASED,
    transitCredits: state.transitCredits - RELEASED,
  }
}

/** A trip that a commit at `at` adds: outbound, with the lines of ADR-0009, section 10. */
function committedTrip(at: number): HubTradeTrip {
  return {
    id: '00000000-0000-4000-8000-00000000d201',
    destination: 'hub',
    hubId: '',
    phase: 'outbound',
    launchedAt: at,
    arriveAt: at + LEG_MS,
    returnAt: at + 2 * LEG_MS,
    lines: LINES,
  }
}

async function releaseEntries() {
  const result = await pool.query<{ amount: string; effective_at: Date; kind: string }>(
    `select e.amount::text, e.effective_at, a.kind from ledger_entries e
     join accounts a on a.id = e.account_id
     where e.kind = 'transit_release' order by e.id`,
  )
  return result.rows
}

async function tripRows() {
  const result = await pool.query<{ id: string; phase: string; updated_at: Date; xmin: string }>(
    'select id, phase, updated_at, xmin::text from trade_trips order by launched_at, id',
  )
  return result.rows
}

describe('DrizzleStationRepository with trade trips', () => {
  it('stores the trip phases and the line sides of the domain, in its order', () => {
    expect(tradeTripPhaseEnum.enumValues).toEqual([...TRADE_TRIP_PHASES])
    expect(tradeSideEnum.enumValues).toEqual([...TRIP_LINE_SIDES])
  })

  it.runIf(runDbTests)(
    'loads the active trips with their lines and the two balances, and no completed trip',
    async () => {
      const { hubId } = await seed()
      const tripId = await insertTrip(hubId)
      await insertTrip(hubId, T0 - 3 * LEG_MS, 'completed')

      const state = await loadStation()

      expect(state?.tradeTrips).toEqual([
        {
          id: tripId,
          destination: 'hub',
          hubId,
          phase: 'outbound',
          launchedAt: T0,
          arriveAt: T0 + LEG_MS,
          returnAt: T0 + 2 * LEG_MS,
          lines: LINES,
        },
      ])
      // The completed trip released its proceeds at its arrival.
      expect(state?.walletCredits).toBe(STARTING_CREDITS + RELEASED)
      expect(state?.transitCredits).toBe(RELEASED)
    },
  )

  it.runIf(runDbTests)(
    'loads zero balances and no trip for a player who has no accounts',
    async () => {
      await clearTestDatabase()
      await pool.query(`insert into players (id, display_name) values ($1, 'Ada')`, [PLAYER_ID])
      await pool.query(`insert into stations (id, player_id, x, y) values ($1, $2, 0, 0)`, [
        STATION_ID,
        PLAYER_ID,
      ])

      const state = await loadStation()

      expect(state).toMatchObject({ tradeTrips: [], walletCredits: 0, transitCredits: 0 })
    },
  )

  it.runIf(runDbTests)(
    'writes the phase and posts the transit release dated at the arrival',
    async () => {
      const { hubId } = await seed()
      await insertTrip(hubId)

      await saveChange(arrived)

      expect(await tripRows()).toEqual([
        expect.objectContaining({ phase: 'returning', updated_at: new Date(T0 + LEG_MS) }),
      ])
      expect(await releaseEntries()).toEqual([
        { amount: String(-RELEASED), effective_at: new Date(T0 + LEG_MS), kind: 'transit' },
        { amount: String(RELEASED), effective_at: new Date(T0 + LEG_MS), kind: 'wallet' },
      ])
      const state = await loadStation()
      expect(state?.walletCredits).toBe(STARTING_CREDITS + RELEASED)
      expect(state?.transitCredits).toBe(0)
      expect(state?.tradeTrips.map((trip) => trip.phase)).toEqual(['returning'])
    },
  )

  it.runIf(runDbTests)(
    'posts nothing for a return, and loads the completed trip no more',
    async () => {
      const { hubId } = await seed()
      await insertTrip(hubId)
      await saveChange(arrived)

      await saveChange((loaded) => ({
        ...loaded,
        lastSimulatedAt: T0 + 2 * LEG_MS,
        tradeTrips: loaded.tradeTrips.map((trip) => ({ ...trip, phase: 'completed' })),
      }))

      expect((await tripRows()).map((row) => row.phase)).toEqual(['completed'])
      expect(await releaseEntries()).toHaveLength(2)
      expect((await loadStation())?.tradeTrips).toEqual([])
    },
  )

  it.runIf(runDbTests)(
    'releases at the arrival when one save takes a trip from outbound to completed',
    async () => {
      const { hubId } = await seed()
      await insertTrip(hubId)

      await saveChange((loaded) => ({
        ...arrived(loaded),
        lastSimulatedAt: T0 + 2 * LEG_MS,
        tradeTrips: loaded.tradeTrips.map((trip) => ({ ...trip, phase: 'completed' })),
      }))

      expect((await releaseEntries()).map((entry) => entry.effective_at)).toEqual([
        new Date(T0 + LEG_MS),
        new Date(T0 + LEG_MS),
      ])
    },
  )

  it.runIf(runDbTests)('writes no trip row when no phase changed', async () => {
    const { hubId } = await seed()
    await insertTrip(hubId)
    const before = await tripRows()

    await saveChange((loaded) => ({ ...loaded, lastSimulatedAt: T0 + 1_000 }))

    expect(await tripRows()).toEqual(before)
    expect(await releaseEntries()).toEqual([])
  })

  it.runIf(runDbTests)(
    'refuses a save that adds a trip outside a commit, drops or changes a trip, moves a phase back or moves credits without a release',
    async () => {
      const { hubId } = await seed()
      await insertTrip(hubId)
      await saveChange(arrived)
      const before = await tripRows()

      const refusals: Array<[string, (loaded: StationState) => StationState, RegExp]> = [
        [
          'an added trip',
          (loaded) => ({
            ...loaded,
            tradeTrips: [
              ...loaded.tradeTrips,
              ...loaded.tradeTrips.map((trip) => ({
                ...trip,
                id: '00000000-0000-4000-8000-00000000d199',
              })),
            ],
          }),
          /added only by its commit/,
        ],
        [
          'a committed trip without its credits',
          (loaded) => ({
            ...loaded,
            tradeTrips: [
              ...loaded.tradeTrips,
              { ...committedTrip(loaded.lastSimulatedAt), lines: LINES.slice(1) },
            ],
          }),
          /do not match/,
        ],
        ['a dropped trip', (loaded) => ({ ...loaded, tradeTrips: [] }), /never recalled/],
        [
          'a changed line',
          (loaded) => ({
            ...loaded,
            tradeTrips: loaded.tradeTrips.map((trip) =>
              trip.destination === 'hub'
                ? {
                    ...trip,
                    lines: trip.lines.map((line) => ({
                      ...line,
                      totalCredits: line.totalCredits + 1,
                    })),
                  }
                : trip,
            ),
          }),
          /only its phase changes/,
        ],
        [
          'a phase moved back',
          (loaded) => ({
            ...loaded,
            tradeTrips: loaded.tradeTrips.map((trip) => ({ ...trip, phase: 'outbound' })),
            transitCredits: RELEASED,
          }),
          /back from returning to outbound/,
        ],
        [
          'credits moved without a release',
          (loaded) => ({ ...loaded, walletCredits: loaded.walletCredits + 1 }),
          /do not match/,
        ],
      ]
      for (const [name, change, message] of refusals) {
        await expect(saveChange(change), name).rejects.toThrow(message)
      }
      expect(await tripRows()).toEqual(before)
      expect(await releaseEntries()).toHaveLength(2)
    },
  )

  it.runIf(runDbTests)(
    'inserts a trip that a commit added, and posts its ledger transaction dated at the launch',
    async () => {
      const { hubId } = await seed()
      const at = T0 + 1_000
      const trip = { ...committedTrip(at), hubId }

      await saveChange((loaded) => ({
        ...loaded,
        lastSimulatedAt: at,
        tradeTrips: [trip],
        transitCredits: loaded.transitCredits + RELEASED,
      }))

      expect((await loadStation())?.tradeTrips).toEqual([trip])
      const commit = await pool.query<{ amount: string; kind: string; account: string }>(
        `select e.amount::text, e.kind, a.kind as account from ledger_entries e
         join accounts a on a.id = e.account_id
         where e.effective_at = $1 order by e.id`,
        [new Date(at)],
      )
      expect(commit.rows).toEqual([
        { amount: '-46332', kind: 'hub_sale', account: 'hub' },
        { amount: '46332', kind: 'hub_sale', account: 'transit' },
        { amount: '-2317', kind: 'commission', account: 'transit' },
        { amount: '2317', kind: 'commission', account: 'hub' },
        { amount: '-21106', kind: 'hub_purchase', account: 'transit' },
        { amount: '21106', kind: 'hub_purchase', account: 'hub' },
      ])
      const state = await loadStation()
      expect(state?.walletCredits).toBe(STARTING_CREDITS)
      expect(state?.transitCredits).toBe(RELEASED)
    },
  )

  it.runIf(runDbTests)('posts a release before a commit that spends it, in one save', async () => {
    const { hubId } = await seed()
    await insertTrip(hubId)
    const at = T0 + LEG_MS
    // A purchase of 30 000 credits: the wallet holds 10 000 until the first trip releases 22 909.
    const purchase: HubTradeTripLine = {
      resourceId: 'water',
      side: 'purchase',
      quantity: 100,
      totalCredits: 30_000,
      commissionCredits: 0,
    }
    const trip = { ...committedTrip(at), hubId, lines: [purchase] }

    await saveChange((loaded) => {
      const settled = arrived(loaded)
      return {
        ...settled,
        tradeTrips: [...settled.tradeTrips, trip],
        walletCredits: settled.walletCredits - 30_000,
      }
    })

    const state = await loadStation()
    expect(state?.walletCredits).toBe(STARTING_CREDITS + RELEASED - 30_000)
    expect(state?.tradeTrips.map((loaded) => loaded.phase)).toEqual(['returning', 'outbound'])
  })

  it.runIf(runDbTests)('refuses rows that break the checks of the trip tables', async () => {
    const { hubId } = await seed()
    const tripId = await insertTrip(hubId)

    const refused = [
      `update trade_trips set return_at = return_at + interval '1 second' where id = '${tripId}'`,
      `update trade_trips set arrive_at = launched_at - interval '1 second',
         return_at = launched_at - interval '2 seconds' where id = '${tripId}'`,
      `update trade_trip_lines set quantity = 0 where trip_id = '${tripId}'`,
      `update trade_trip_lines set total_credits = -1, commission_credits = 0 where trip_id = '${tripId}'`,
      `update trade_trip_lines set commission_credits = total_credits + 1 where trip_id = '${tripId}'`,
      `update trade_trip_lines set commission_credits = 1 where side = 'purchase'`,
      `insert into trade_trip_lines (trip_id, resource_id, side, quantity, total_credits, commission_credits)
         values ('${tripId}', 'water', 'sale', 1, 1, 0)`,
    ]
    for (const statement of refused) {
      await expect(db.execute(sql.raw(statement)), statement).rejects.toThrow()
    }
  })
})
