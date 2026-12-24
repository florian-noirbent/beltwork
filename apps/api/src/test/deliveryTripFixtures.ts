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
const EXAMPLE_CONTRACT_REWARDS = { mars: 3_000, moon: 2_400 } as const

/**
 * The two contracts of ADR-0011, section 14, with a demand of 800 units each, nothing delivered,
 * and the hub rows and contract accounts they need.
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
 * The lines of ADR-0011, section 14: 10 station parts for the Mars contract (30 000 credits) and 5
 * rig kits for the Moon contract (12 000 credits).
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

type TestDeliveryTrip = {
  readonly stationId: string
  readonly playerId: string
  readonly contractWeekId: string
  readonly launchedAt: number
  /** The outbound leg: the meeting with the cycler is at `launchedAt + outMs`. */
  readonly outMs: number
  /** May differ from the outbound leg. */
  readonly backMs: number
  readonly meetingPoint: Point
  readonly lines: readonly DeliveryTripLine[]
  /** `outbound` by default. A trip in a later phase has had its release posted as well. */
  readonly phase?: TradeTripPhase
}

/**
 * Stands in for the delivery commit, with its `contract_reward` transaction. It moves no goods,
 * changes no contract and does not move the station's wake row, so the station sees the trip from
 * its next settle on.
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
