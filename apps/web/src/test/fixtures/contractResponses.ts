import {
  contractLeaderboardResponseSchema,
  contractSchema,
  contractsResponseSchema,
  deliveryQuoteResponseSchema,
  leaderboardEntrySchema,
  type ContractResponse,
  type ContractsResponse,
  type DeliveryQuoteResponse,
} from '@beltwork/contracts'
import { closestApproach, lastDeliveryInstant, meetCycler } from '@beltwork/domain'
import { fixtureBuilder, fixtureId } from './apiResponses'

/**
 * API response fixtures of the contracts page and the trip to the Aldrin Cycler. The station facts
 * and the quote times are computed with the cycler functions of `@beltwork/domain`, as the API
 * computes them.
 */

/** The week of the fixtures: Monday 2027-01-04 to Monday 2027-01-11, UTC. */
export const FIXTURE_WEEK = {
  opensAt: Date.parse('2027-01-04T00:00:00.000Z'),
  closesAt: Date.parse('2027-01-11T00:00:00.000Z'),
} as const

/** Wednesday 2027-01-06 at 12:00 UTC, in the fixture week. */
export const FIXTURE_WEDNESDAY_NOON = Date.parse('2027-01-06T12:00:00.000Z')

/** From the west side to the east side. */
export const FIXTURE_CYCLER_PATH = { entry: { x: 0, y: 3000 }, exit: { x: 10_000, y: 6000 } }

export const FIXTURE_STATION = { position: { x: 4_000, y: 5_000 }, speedUnitsPerMin: 300 } as const

export const MARS_CONTRACT_ID = fixtureId(901)
export const MOON_CONTRACT_ID = fixtureId(902)

/** The last instant of the week at which the fixture station can still send a delivery. */
export function fixtureLastDeliveryAt(): number {
  const last = lastDeliveryInstant(
    FIXTURE_CYCLER_PATH,
    FIXTURE_WEEK,
    FIXTURE_STATION.position,
    FIXTURE_STATION.speedUnitsPerMin,
  )
  if (last === null) {
    throw new Error('the fixture station must reach the cycler this week')
  }
  return last
}

export const buildLeaderboardEntry = fixtureBuilder(leaderboardEntrySchema, {
  rank: 1,
  player_id: fixtureId(950),
  display_name: 'Rival',
  units: 40,
  reached_at: '2027-01-05T10:00:00.000Z',
  is_own: false,
})

/** Metal plates, open, with one other contributor and a predecessor. */
export const buildContract = fixtureBuilder(contractSchema, {
  id: MARS_CONTRACT_ID,
  hub_id: 'ares_depot',
  resource_id: 'metal_plates',
  reward_per_unit_credits: 3_000,
  demand_units: 800,
  committed_units: 40,
  filled_at: null,
  budget_credits: 2_400_000,
  contribution: null,
  total_contributors: 1,
  leaderboard_top: [buildLeaderboardEntry()],
  previous: { reward_per_unit_credits: 2_400, demand_units: 1_000 },
})

/** Coolant cells, open, with no delivery and no predecessor. */
export function buildMoonContract(overrides: Partial<ContractResponse> = {}): ContractResponse {
  return buildContract({
    id: MOON_CONTRACT_ID,
    hub_id: 'tranquility_relay',
    resource_id: 'coolant_cells',
    reward_per_unit_credits: 2_000,
    demand_units: 500,
    committed_units: 0,
    budget_credits: 1_000_000,
    total_contributors: 0,
    leaderboard_top: [],
    previous: null,
    ...overrides,
  })
}

/** The current fixture week, a station at the gate (level 5 of 5) and the two contracts. */
export function buildContractsResponse(
  overrides: Partial<ContractsResponse> = {},
): ContractsResponse {
  return contractsResponseSchema.parse({
    week: {
      id: fixtureId(900),
      opens_at: new Date(FIXTURE_WEEK.opensAt).toISOString(),
      closes_at: new Date(FIXTURE_WEEK.closesAt).toISOString(),
      current: true,
      cycler_path: FIXTURE_CYCLER_PATH,
    },
    station: {
      position: FIXTURE_STATION.position,
      freighter_speed_units_per_min: FIXTURE_STATION.speedUnitsPerMin,
      last_delivery_at: new Date(fixtureLastDeliveryAt()).toISOString(),
      closest_approach_at: new Date(
        closestApproach(FIXTURE_CYCLER_PATH, FIXTURE_WEEK, FIXTURE_STATION.position),
      ).toISOString(),
    },
    delivery_gate: { min_trade_dock_level: 5, trade_dock_level: 5, station_may_deliver: true },
    contracts: [buildContract(), buildMoonContract()],
    ...overrides,
  })
}

export const buildContractLeaderboardResponse = fixtureBuilder(contractLeaderboardResponseSchema, {
  contract_id: MARS_CONTRACT_ID,
  total_contributors: 1,
  entries: [buildLeaderboardEntry()],
  next_cursor: null,
})

/** For a trip from the fixture station that leaves at an instant. */
export function buildDeliveryQuoteResponse(
  atMs: number,
  lines: readonly {
    contractId: string
    resourceId: string
    quantity: number
    rewardPerUnit: number
    maxQuantity: number
  }[],
): DeliveryQuoteResponse {
  const meeting = meetCycler(
    FIXTURE_CYCLER_PATH,
    FIXTURE_WEEK,
    FIXTURE_STATION.position,
    FIXTURE_STATION.speedUnitsPerMin,
    atMs,
  )
  if (!meeting.ok) {
    throw new Error('the fixture quote must meet the cycler')
  }
  return deliveryQuoteResponseSchema.parse({
    contract_week_id: fixtureId(900),
    lines: lines.map((line) => ({
      contract_id: line.contractId,
      resource_id: line.resourceId,
      quantity: line.quantity,
      reward_per_unit_credits: line.rewardPerUnit,
      reward_credits: line.quantity * line.rewardPerUnit,
      max_quantity: line.maxQuantity,
    })),
    reward_credits: lines.reduce((sum, line) => sum + line.quantity * line.rewardPerUnit, 0),
    departs_at: new Date(atMs).toISOString(),
    arrive_at: new Date(meeting.meeting.arriveAt).toISOString(),
    meeting_point: meeting.meeting.meetingPoint,
    return_at: new Date(meeting.meeting.returnAt).toISOString(),
  })
}
