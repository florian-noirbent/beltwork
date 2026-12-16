import type { DeliveryTrip, StationState } from '@beltwork/domain'
import { sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { openPlayerWallet } from '../application/wallet.js'
import { db, pool } from '../db/client.js'
import { withStationLock } from '../db/row-locks.js'
import {
  DELIVERY_TEST_WEEK,
  exampleDeliveryLines,
  insertCommittedDeliveryTrip,
  insertDeliveryContracts,
  type TestDeliveryContracts,
} from '../test/deliveryTripFixtures.js'
import { insertContractRow, insertWeekRow, weekAfter } from '../test/contractFixtures.js'
import { clearTestDatabase } from '../test/testDatabase.js'
import { insertCommittedTradeTrip, insertTestHub } from '../test/tradeTripFixtures.js'
import { DrizzleLedger } from './ledger.js'
import { DrizzleStationRepository } from './station.repository.js'

/**
 * Delivery trips in `DrizzleStationRepository` (roadmap item P6-17, ADR-0011, section 7): the load
 * of a trip to the cycler with its meeting point and its delivery lines, the save of its phases
 * and of the `transit_release` of its reward, the insert of a trip that a delivery commit added
 * with its `contract_reward` transaction, and the checks of the trip tables, with the composite
 * foreign keys of P6-18 that keep a delivery line's contract in its trip's week. Trips are inserted
 * by the test, as the delivery commit of P6-18 will write them.
 */

const runDbTests = process.env.RUN_DB_TESTS === '1'
const ledger = new DrizzleLedger()
const repository = new DrizzleStationRepository(ledger)

const PLAYER_ID = '00000000-0000-4000-8000-00000000a171'
const STATION_ID = '00000000-0000-4000-8000-00000000b171'
const T0 = Date.parse('2027-01-06T12:00:00.000Z')
/** The legs of ADR-0011, section 14, with a return leg that differs from the outbound one. */
const OUT_MS = 204_075
const BACK_MS = 204_074
const MEETING_POINT = { x: 3574.8, y: 4072.44 }
const REWARD = 42_000
const STARTING_CREDITS = 10_000

/** A station of a player with a wallet of 10 000 credits, simulated up to `T0`, and the contracts. */
async function seed(): Promise<TestDeliveryContracts> {
  await clearTestDatabase()
  await pool.query(`insert into players (id, display_name) values ($1, 'Ada')`, [PLAYER_ID])
  await pool.query(
    `insert into stations (id, player_id, x, y, last_simulated_at) values ($1, $2, 4000, 5000, $3)`,
    [STATION_ID, PLAYER_ID, new Date(T0)],
  )
  await db.transaction((tx) =>
    openPlayerWallet(ledger, tx, {
      playerId: PLAYER_ID,
      startingCredits: STARTING_CREDITS,
      effectiveAt: new Date(T0),
    }),
  )
  return insertDeliveryContracts()
}

function insertTrip(contracts: TestDeliveryContracts): Promise<string> {
  return insertCommittedDeliveryTrip({
    stationId: STATION_ID,
    playerId: PLAYER_ID,
    contractWeekId: contracts.contractWeekId,
    launchedAt: T0,
    outMs: OUT_MS,
    backMs: BACK_MS,
    meetingPoint: MEETING_POINT,
    lines: exampleDeliveryLines(contracts),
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

/** The ledger entries of one effective instant, with the kind of their account. */
async function entriesAt(at: number) {
  const result = await pool.query<{ amount: string; kind: string; account: string; hub: string }>(
    `select e.amount::text, e.kind, a.kind as account, coalesce(a.hub_id, '') as hub
     from ledger_entries e join accounts a on a.id = e.account_id
     where e.effective_at = $1 and e.kind <> 'starting_grant' order by e.id`,
    [new Date(at)],
  )
  return result.rows
}

describe('DrizzleStationRepository with delivery trips', () => {
  it.runIf(runDbTests)(
    'loads a delivery trip with its contract week, its meeting point and its lines',
    async () => {
      const contracts = await seed()
      const tripId = await insertTrip(contracts)

      const state = await loadStation()

      const expected: DeliveryTrip = {
        id: tripId,
        destination: 'cycler',
        contractWeekId: contracts.contractWeekId,
        meetingPoint: MEETING_POINT,
        phase: 'outbound',
        launchedAt: T0,
        arriveAt: T0 + OUT_MS,
        returnAt: T0 + OUT_MS + BACK_MS,
        // Loaded by resource id.
        lines: [...exampleDeliveryLines(contracts)].reverse(),
      }
      expect(state?.tradeTrips).toEqual([expected])
      expect(state?.walletCredits).toBe(STARTING_CREDITS)
      expect(state?.transitCredits).toBe(REWARD)
    },
  )

  it.runIf(runDbTests)(
    'posts the release of the reward dated at the meeting, then completes the trip with no entry',
    async () => {
      const contracts = await seed()
      await insertTrip(contracts)

      await saveChange((loaded) => ({
        ...loaded,
        lastSimulatedAt: T0 + OUT_MS,
        tradeTrips: loaded.tradeTrips.map((trip) => ({ ...trip, phase: 'returning' })),
        walletCredits: loaded.walletCredits + REWARD,
        transitCredits: loaded.transitCredits - REWARD,
      }))
      await saveChange((loaded) => ({
        ...loaded,
        lastSimulatedAt: T0 + OUT_MS + BACK_MS,
        tradeTrips: loaded.tradeTrips.map((trip) => ({ ...trip, phase: 'completed' })),
      }))

      expect(await entriesAt(T0 + OUT_MS)).toEqual([
        { amount: String(-REWARD), kind: 'transit_release', account: 'transit', hub: '' },
        { amount: String(REWARD), kind: 'transit_release', account: 'wallet', hub: '' },
      ])
      expect(await entriesAt(T0 + OUT_MS + BACK_MS)).toEqual([])
      const state = await loadStation()
      expect(state?.tradeTrips).toEqual([])
      expect(state?.walletCredits).toBe(STARTING_CREDITS + REWARD)
      expect(state?.transitCredits).toBe(0)
    },
  )

  it.runIf(runDbTests)(
    'inserts a delivery trip that a commit added, and posts one contract_reward per line from the issuer',
    async () => {
      const contracts = await seed()
      const at = T0 + 1_000
      const trip: DeliveryTrip = {
        id: '00000000-0000-4000-8000-00000000d171',
        destination: 'cycler',
        contractWeekId: contracts.contractWeekId,
        meetingPoint: MEETING_POINT,
        phase: 'outbound',
        launchedAt: at,
        arriveAt: at + OUT_MS,
        returnAt: at + OUT_MS + BACK_MS,
        lines: exampleDeliveryLines(contracts),
      }

      await saveChange((loaded) => ({
        ...loaded,
        lastSimulatedAt: at,
        tradeTrips: [trip],
        transitCredits: loaded.transitCredits + REWARD,
      }))

      const state = await loadStation()
      expect(state?.tradeTrips).toEqual([{ ...trip, lines: [...trip.lines].reverse() }])
      expect(state?.transitCredits).toBe(REWARD)
      expect(await entriesAt(at)).toEqual([
        { amount: '-30000', kind: 'contract_reward', account: 'contract', hub: 'ares_depot' },
        { amount: '30000', kind: 'contract_reward', account: 'transit', hub: '' },
        {
          amount: '-12000',
          kind: 'contract_reward',
          account: 'contract',
          hub: 'tranquility_relay',
        },
        { amount: '12000', kind: 'contract_reward', account: 'transit', hub: '' },
      ])
    },
  )

  it.runIf(runDbTests)(
    'refuses a save that changes the meeting point or the contract of a line',
    async () => {
      const contracts = await seed()
      await insertTrip(contracts)

      const changes: Array<[string, (trip: DeliveryTrip) => DeliveryTrip]> = [
        ['the meeting point', (trip) => ({ ...trip, meetingPoint: { x: 0, y: 0 } })],
        [
          'the contract of a line',
          (trip) => ({
            ...trip,
            lines: trip.lines.map((line, index) =>
              index === 0 ? { ...line, contractId: '00000000-0000-4000-8000-0000000000ff' } : line,
            ),
          }),
        ],
      ]
      for (const [name, change] of changes) {
        await expect(
          saveChange((loaded) => ({
            ...loaded,
            tradeTrips: loaded.tradeTrips.map((trip) =>
              trip.destination === 'cycler' ? change(trip) : trip,
            ),
          })),
          name,
        ).rejects.toThrow(/only its phase changes/)
      }
    },
  )

  it.runIf(runDbTests)(
    'refuses rows that break the destination checks of the trip tables',
    async () => {
      const contracts = await seed()
      const hubId = await insertTestHub()
      const tripId = await insertTrip(contracts)
      const week = contracts.contractWeekId
      const trip = (columns: string, values: string) =>
        `insert into trade_trips (station_id, phase, launched_at, arrive_at, return_at, ${columns})
       values ('${STATION_ID}', 'outbound', now(), now(), now(), ${values})`

      const refused = [
        [
          'both destinations',
          'trade_trips_destination_chk',
          trip('hub_id, contract_week_id, meet_x, meet_y', `'${hubId}', '${week}', 1, 1`),
        ],
        ['no destination', 'trade_trips_destination_chk', trip('meet_x, meet_y', '1, 1')],
        [
          'no destination and no meeting point',
          'trade_trips_destination_chk',
          `insert into trade_trips (station_id, phase, launched_at, arrive_at, return_at) values ('${STATION_ID}', 'outbound', now(), now(), now())`,
        ],
        [
          'a contract week without a meeting point',
          'trade_trips_meeting_point_chk',
          trip('contract_week_id', `'${week}'`),
        ],
        [
          'half a meeting point',
          'trade_trips_meeting_point_chk',
          trip('contract_week_id, meet_x', `'${week}', 1`),
        ],
        [
          'a meeting point on a trip to a hub',
          'trade_trips_meeting_point_chk',
          trip('hub_id, meet_x, meet_y', `'${hubId}', 1, 1`),
        ],
        [
          'a delivery that returns before it meets the cycler',
          'trade_trips_legs_chk',
          `update trade_trips set return_at = arrive_at - interval '1 millisecond' where id = '${tripId}'`,
        ],
        [
          'a delivery line without a contract',
          'trade_trip_lines_contract_chk',
          `update trade_trip_lines set contract_id = null where trip_id = '${tripId}'`,
        ],
        [
          'a sale line with a contract',
          'trade_trip_lines_contract_chk',
          `update trade_trip_lines set side = 'sale' where trip_id = '${tripId}'`,
        ],
        [
          'a delivery line with a commission',
          'trade_trip_lines_purchase_commission_chk',
          `update trade_trip_lines set commission_credits = 1 where trip_id = '${tripId}'`,
        ],
      ] as const
      // Each row is refused by the check it breaks, not by another one.
      for (const [name, constraint, statement] of refused) {
        await expect(db.execute(sql.raw(statement)), name).rejects.toMatchObject({
          cause: { constraint },
        })
      }

      // The two legs of a delivery trip may differ.
      await expect(
        db.execute(
          sql.raw(
            `update trade_trips set return_at = arrive_at + interval '1 hour' where id = '${tripId}'`,
          ),
        ),
      ).resolves.toBeDefined()
    },
  )

  it.runIf(runDbTests)(
    "refuses a delivery line whose contract is not of its trip's contract week",
    async () => {
      const contracts = await seed()
      const hubId = await insertTestHub()
      const tripId = await insertTrip(contracts)
      const otherWeekId = await insertWeekRow(weekAfter(DELIVERY_TEST_WEEK, 1))
      const otherContractId = await insertContractRow({
        contractWeekId: otherWeekId,
        rewardPerUnit: 3_000,
        demandUnits: 800,
      })
      const hubTripId = await insertCommittedTradeTrip({
        stationId: STATION_ID,
        playerId: PLAYER_ID,
        hubId,
        launchedAt: T0,
        legMs: 1_000,
        lines: [
          {
            resourceId: 'water',
            side: 'sale',
            quantity: 1,
            totalCredits: 10,
            commissionCredits: 0,
          },
        ],
      })
      const marsLine = `trip_id = '${tripId}' and contract_id = '${contracts.marsContractId}'`

      const refused = [
        [
          'a contract of another week',
          'trade_trip_lines_contract_week_fk',
          `update trade_trip_lines set contract_id = '${otherContractId}' where ${marsLine}`,
        ],
        [
          'another week than the trip',
          'trade_trip_lines_trip_week_fk',
          `update trade_trip_lines set contract_id = '${otherContractId}', contract_week_id = '${otherWeekId}' where ${marsLine}`,
        ],
        [
          'a delivery line without its week',
          'trade_trip_lines_contract_week_chk',
          `update trade_trip_lines set contract_week_id = null where ${marsLine}`,
        ],
        [
          'a delivery line on a trip to a hub',
          'trade_trip_lines_trip_week_fk',
          `insert into trade_trip_lines (trip_id, resource_id, side, contract_id, contract_week_id,
             quantity, total_credits, commission_credits)
           values ('${hubTripId}', 'station_parts', 'deliver', '${contracts.marsContractId}',
             '${contracts.contractWeekId}', 1, 3000, 0)`,
        ],
      ] as const
      for (const [name, constraint, statement] of refused) {
        await expect(db.execute(sql.raw(statement)), name).rejects.toMatchObject({
          cause: { constraint },
        })
      }
    },
  )
})
