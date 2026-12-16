import {
  tradeTripTransitCredits,
  type ContractWeek,
  type CyclerPath,
  type DeliveryTrip,
  type DeliveryTripLine,
  type Point,
  type TradeTripPhase,
} from '@beltwork/domain'
import { issuingHubIds } from '../application/contract/contract-rules.js'
import { db } from '../db/client.js'
import { withStationLock } from '../db/row-locks.js'
import { accounts, tradeTripLines, tradeTrips } from '../db/schema.js'
import { DrizzleLedger } from '../infra/ledger.js'
import { deliveryTripCommitMovements, tradeTripLineRowValues } from '../infra/trade-trip-rows.js'
import {
  insertContractRow,
  insertIssuingHubs,
  insertWeekRow,
  templateOf,
  testContractRules,
  weekAt,
} from './contractFixtures.js'

const ledger = new DrizzleLedger()

/** The week of ADR-0011, section 14: Monday 2027-01-04 to Monday 2027-01-11. */
export const DELIVERY_TEST_WEEK: ContractWeek = weekAt('2027-01-04T00:00:00.000Z')

/** A contract week with two contracts, one of each issuer, and their contract accounts. */
export type TestDeliveryContracts = {
  readonly contractWeekId: string
  /** The Mars contract for station parts, at 3 000 credits per unit. */
  readonly marsContractId: string
  /** The Moon contract for rig kits, at 2 400 credits per unit. */
  readonly moonContractId: string
}

/** The path of ADR-0011, section 14: west to east, from (0, 3000) to (10000, 6000). */
export const EXAMPLE_CYCLER_PATH: CyclerPath = {
  entry: { x: 0, y: 3_000 },
  exit: { x: 10_000, y: 6_000 },
}

/** The rewards per unit of the two contracts of ADR-0011, section 14. */
export const EXAMPLE_CONTRACT_REWARDS = { mars: 3_000, moon: 2_400 } as const

/**
 * Creates the hub rows and the contract accounts of the issuing hubs, where they are missing, the
 * row of a contract week and the two contracts of ADR-0011, section 14, with a demand of 800 units
 * each and nothing delivered. Each contract's budget is its reward times its demand, and it counts
 * 7 active player days.
 *
 * @param week The week. Defaults to {@link DELIVERY_TEST_WEEK}.
 * @param options The cycler's path (by default the config's for the week), the demand of each
 *   contract (by default 800 units) and the rewards per unit (by default
 *   {@link EXAMPLE_CONTRACT_REWARDS}).
 * @returns The ids of the week and of the two contracts.
 */
export async function insertDeliveryContracts(
  week: ContractWeek = DELIVERY_TEST_WEEK,
  options: {
    readonly path?: CyclerPath
    readonly demandUnits?: number
    readonly rewards?: { readonly mars: number; readonly moon: number }
  } = {},
): Promise<TestDeliveryContracts> {
  await insertIssuingHubs()
  await db
    .insert(accounts)
    .values(issuingHubIds(testContractRules).map((hubId) => ({ kind: 'contract' as const, hubId })))
    .onConflictDoNothing()
  const contractWeekId = await insertWeekRow(week, options.path)
  const demandUnits = options.demandUnits ?? 800
  const rewards = options.rewards ?? EXAMPLE_CONTRACT_REWARDS
  const marsContractId = await insertContractRow({
    contractWeekId,
    template: templateOf('ares_depot'),
    rewardPerUnit: rewards.mars,
    demandUnits,
  })
  const moonContractId = await insertContractRow({
    contractWeekId,
    template: templateOf('tranquility_relay'),
    rewardPerUnit: rewards.moon,
    demandUnits,
  })
  return { contractWeekId, marsContractId, moonContractId }
}

/**
 * The lines of ADR-0011, section 14: 10 station parts for the Mars contract (30 000 credits) and
 * 5 rig kits for the Moon contract (12 000 credits).
 *
 * @param contracts The contracts of {@link insertDeliveryContracts}.
 * @returns The two lines, a reward of 42 000 credits in all.
 */
export function exampleDeliveryLines(contracts: TestDeliveryContracts): DeliveryTripLine[] {
  return [
    {
      side: 'deliver',
      contractId: contracts.marsContractId,
      resourceId: 'station_parts',
      quantity: 10,
      totalCredits: 30_000,
      commissionCredits: 0,
    },
    {
      side: 'deliver',
      contractId: contracts.moonContractId,
      resourceId: 'rig_kits',
      quantity: 5,
      totalCredits: 12_000,
      commissionCredits: 0,
    },
  ]
}

/** A delivery trip to insert, as the delivery commit of roadmap item `P6-18` writes it. */
export type TestDeliveryTrip = {
  readonly stationId: string
  /** Owner of the station, whose transit account the commit's rewards reach. */
  readonly playerId: string
  readonly contractWeekId: string
  /** Commit instant, in whole milliseconds since the epoch. */
  readonly launchedAt: number
  /** The outbound leg: the meeting with the cycler is at `launchedAt + outMs`. */
  readonly outMs: number
  /** The return leg from the meeting point, which may differ from the outbound leg. */
  readonly backMs: number
  readonly meetingPoint: Point
  readonly lines: readonly DeliveryTripLine[]
  /**
   * Defaults to `outbound`. A trip in a later phase has had its release posted as well, as the
   * settle at its meeting would have.
   */
  readonly phase?: TradeTripPhase
}

/**
 * Inserts a committed delivery trip and posts its commit's `contract_reward` transaction, under
 * the station lock, in the way the delivery commit of roadmap item `P6-18` does: it stands in for
 * that commit in tests that need a delivery trip without the commit route. A trip that is past
 * `outbound` also gets the `transit_release` of its meeting. It moves no goods, changes no
 * contract and no contribution, and does not move the station's wake row, so the station sees the
 * trip from its next settle on.
 *
 * @param trip The trip.
 * @returns The trip id.
 * @throws Error when the player has no accounts or a contract has no paying account.
 */
export async function insertCommittedDeliveryTrip(trip: TestDeliveryTrip): Promise<string> {
  return db.transaction(async (tx) => {
    await withStationLock(tx, trip.stationId)
    const playerAccounts = await ledger.findPlayerAccounts(tx, trip.playerId)
    if (!playerAccounts) {
      throw new Error(`player ${trip.playerId} has no accounts`)
    }
    const [row] = await tx
      .insert(tradeTrips)
      .values({
        stationId: trip.stationId,
        hubId: null,
        contractWeekId: trip.contractWeekId,
        meetX: trip.meetingPoint.x,
        meetY: trip.meetingPoint.y,
        phase: trip.phase ?? 'outbound',
        launchedAt: new Date(trip.launchedAt),
        arriveAt: new Date(trip.launchedAt + trip.outMs),
        returnAt: new Date(trip.launchedAt + trip.outMs + trip.backMs),
      })
      .returning({ id: tradeTrips.id })
    if (!row) {
      throw new Error('no delivery trip inserted')
    }
    const committed: DeliveryTrip = {
      id: row.id,
      destination: 'cycler',
      contractWeekId: trip.contractWeekId,
      meetingPoint: trip.meetingPoint,
      launchedAt: trip.launchedAt,
      arriveAt: trip.launchedAt + trip.outMs,
      returnAt: trip.launchedAt + trip.outMs + trip.backMs,
      phase: trip.phase ?? 'outbound',
      lines: trip.lines,
    }
    await tx.insert(tradeTripLines).values(tradeTripLineRowValues(committed))

    const contractAccounts = await ledger.findContractAccountIds(
      tx,
      trip.lines.map((line) => line.contractId),
    )
    const movements = deliveryTripCommitMovements(
      committed,
      contractAccounts,
      playerAccounts.transit.id,
    )
    if (movements.length > 0) {
      await ledger.post(tx, { effectiveAt: new Date(trip.launchedAt), movements })
    }
    const released = tradeTripTransitCredits(trip.lines)
    if (committed.phase !== 'outbound' && released > 0) {
      await ledger.post(tx, {
        effectiveAt: new Date(committed.arriveAt),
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
