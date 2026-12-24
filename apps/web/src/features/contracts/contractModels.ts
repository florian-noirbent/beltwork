import type {
  ContractLeaderboardResponse,
  ContractResponse,
  ContractsResponse,
  HubsResponse,
  LeaderboardEntry,
} from '@beltwork/contracts'
import type { CyclerPath, DeliveryWeek, Point } from '@beltwork/domain'

export type ContractWeekView = {
  id: string
  opensAtMs: number
  /** Deliveries are counted before it. */
  closesAtMs: number
  /** The only week that takes deliveries. */
  current: boolean
  path: CyclerPath
}

export type ContractStationView = {
  position: Point
  freighterSpeedUnitsPerMin: number
  /** The latest commit instant that still meets the cycler. */
  lastDeliveryAtMs: number | null
  /** When the cycler passes nearest to the station. */
  closestApproachAtMs: number
}

export type DeliveryGateView = {
  minTradeDockLevel: number
  /** Zero without one. */
  tradeDockLevel: number
}

export type LeaderboardRow = {
  rank: number
  /** `null` for a deleted player. */
  displayName: string | null
  units: number
  /** Commit time of the player's latest delivery to the contract. */
  reachedAtMs: number
  isOwn: boolean
}

export type ContractView = {
  id: string
  hubId: string
  resourceId: string
  rewardPerUnitCredits: number
  demandUnits: number
  /** By every player, counted at commit. */
  committedUnits: number
  /** `null` until the demand is reached. */
  filledAtMs: number | null
  /** `null` when the player delivered nothing. */
  contribution: { rank: number; units: number; reachedAtMs: number } | null
  totalContributors: number
  leaderboardTop: LeaderboardRow[]
  /**
   * The same template's contract the week before. `null` for a past week and for a template's first
   * contract.
   */
  previous: { rewardPerUnitCredits: number; demandUnits: number } | null
}

type ContractIssuer = {
  hubId: string
  name: string
  operator: 'mars' | 'moon'
}

export type ContractsSnapshot = {
  week: ContractWeekView
  /** `null` for a past week and for a player without a station. */
  station: ContractStationView | null
  gate: DeliveryGateView
  contracts: ContractView[]
  /** In the market's order. */
  issuers: ContractIssuer[]
}

export type LeaderboardPage = {
  totalContributors: number
  rows: LeaderboardRow[]
  nextCursor: string | null
}

function toLeaderboardRow(entry: LeaderboardEntry): LeaderboardRow {
  return {
    rank: entry.rank,
    displayName: entry.display_name,
    units: entry.units,
    reachedAtMs: Date.parse(entry.reached_at),
    isOwn: entry.is_own,
  }
}

function toContractView(contract: ContractResponse): ContractView {
  return {
    id: contract.id,
    hubId: contract.hub_id,
    resourceId: contract.resource_id,
    rewardPerUnitCredits: contract.reward_per_unit_credits,
    demandUnits: contract.demand_units,
    committedUnits: contract.committed_units,
    filledAtMs: contract.filled_at === null ? null : Date.parse(contract.filled_at),
    contribution:
      contract.contribution === null
        ? null
        : {
            rank: contract.contribution.rank,
            units: contract.contribution.units,
            reachedAtMs: Date.parse(contract.contribution.reached_at),
          },
    totalContributors: contract.total_contributors,
    leaderboardTop: contract.leaderboard_top.map(toLeaderboardRow),
    previous:
      contract.previous === null
        ? null
        : {
            rewardPerUnitCredits: contract.previous.reward_per_unit_credits,
            demandUnits: contract.previous.demand_units,
          },
  }
}

export function toContractsSnapshot(
  response: ContractsResponse,
  hubs: HubsResponse,
): ContractsSnapshot {
  const { week, station, delivery_gate: gate } = response
  return {
    week: {
      id: week.id,
      opensAtMs: Date.parse(week.opens_at),
      closesAtMs: Date.parse(week.closes_at),
      current: week.current,
      path: { entry: week.cycler_path.entry, exit: week.cycler_path.exit },
    },
    station:
      station === null
        ? null
        : {
            position: station.position,
            freighterSpeedUnitsPerMin: station.freighter_speed_units_per_min,
            lastDeliveryAtMs:
              station.last_delivery_at === null ? null : Date.parse(station.last_delivery_at),
            closestApproachAtMs: Date.parse(station.closest_approach_at),
          },
    gate: { minTradeDockLevel: gate.min_trade_dock_level, tradeDockLevel: gate.trade_dock_level },
    contracts: response.contracts.map(toContractView),
    issuers: hubs.hubs.map((hub) => ({ hubId: hub.id, name: hub.name, operator: hub.operator })),
  }
}

export function toLeaderboardPage(response: ContractLeaderboardResponse): LeaderboardPage {
  return {
    totalContributors: response.total_contributors,
    rows: response.entries.map(toLeaderboardRow),
    nextCursor: response.next_cursor,
  }
}

/**
 * The browser does not know whether the next week was created: it assumes that it was not, until
 * `closesAt`.
 */
export function deliveryWeekOf(week: ContractWeekView): DeliveryWeek {
  return {
    opensAt: week.opensAtMs,
    closesAt: week.closesAtMs,
    path: week.path,
    hasSuccessor: false,
  }
}
