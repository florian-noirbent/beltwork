import type {
  ContractLeaderboardResponse,
  ContractResponse,
  ContractsResponse,
  HubsResponse,
  LeaderboardEntry,
} from '@beltwork/contracts'
import type { CyclerPath, DeliveryWeek, Point } from '@beltwork/domain'

/**
 * The view models of the contracts page (`/contracts`) and of the trip to the Aldrin Cycler, and
 * their mapping from `GET /v1/contracts`, `GET /v1/contracts/:contractId/leaderboard` and
 * `GET /v1/hubs` (ADR-0011). Instants are epoch milliseconds.
 */

/** A contract week and the path of its cycler. */
export type ContractWeekView = {
  id: string
  /** Monday at 00:00 UTC. */
  opensAtMs: number
  /** `opensAtMs` plus seven days. Deliveries are counted before it. */
  closesAtMs: number
  /** Whether this is the week of the current time, the only one that takes deliveries. */
  current: boolean
  path: CyclerPath
}

/** The player's station and freighter, for a delivery in the current week. */
export type ContractStationView = {
  position: Point
  freighterSpeedUnitsPerMin: number
  /** The latest commit instant that still meets the cycler, as the API computed it. */
  lastDeliveryAtMs: number | null
  /** When the cycler passes nearest to the station, as the API computed it. */
  closestApproachAtMs: number
}

/** The Trade Dock gate of contracts (decision D30), as the API reports it. */
export type DeliveryGateView = {
  minTradeDockLevel: number
  /** The stored Trade Dock level, zero without one. */
  tradeDockLevel: number
}

/** One row of a contract's participation leaderboard (ADR-0011, section 9). */
export type LeaderboardRow = {
  rank: number
  /** `null` for a deleted player. */
  displayName: string | null
  units: number
  /** Commit time of the player's latest delivery to the contract. */
  reachedAtMs: number
  /** Whether the row is the player's own, as the API marks it. */
  isOwn: boolean
}

/** One contract of a week. */
export type ContractView = {
  id: string
  /** The issuing hub. */
  hubId: string
  resourceId: string
  rewardPerUnitCredits: number
  demandUnits: number
  /** Units delivered by every player, counted at commit. */
  committedUnits: number
  /** When the demand was reached, or `null`. */
  filledAtMs: number | null
  /** The player's contribution, or `null` when they delivered nothing to it. */
  contribution: { rank: number; units: number; reachedAtMs: number } | null
  totalContributors: number
  /** The first rows of the leaderboard, in its order. */
  leaderboardTop: LeaderboardRow[]
  /**
   * The reward and demand of the same template's contract the week before, which this one was
   * sized from; `null` for a past week and for a template's first contract.
   */
  previous: { rewardPerUnitCredits: number; demandUnits: number } | null
}

/** An issuer of contracts: a hub, with the name and operator the market shows. */
export type ContractIssuer = {
  hubId: string
  name: string
  operator: 'mars' | 'moon'
}

/** What the contracts feed loads: a week with its contracts and their issuers. */
export type ContractsSnapshot = {
  week: ContractWeekView
  /** `null` for a past week and for a player without a station. */
  station: ContractStationView | null
  gate: DeliveryGateView
  contracts: ContractView[]
  /** The hubs that may issue contracts, in the market's order. */
  issuers: ContractIssuer[]
}

/** One page of a full leaderboard. */
export type LeaderboardPage = {
  totalContributors: number
  rows: LeaderboardRow[]
  nextCursor: string | null
}

/**
 * Maps one leaderboard row.
 *
 * @param entry The parsed row.
 * @returns The view model.
 */
export function toLeaderboardRow(entry: LeaderboardEntry): LeaderboardRow {
  return {
    rank: entry.rank,
    displayName: entry.display_name,
    units: entry.units,
    reachedAtMs: Date.parse(entry.reached_at),
    isOwn: entry.is_own,
  }
}

/**
 * Maps one contract of `GET /v1/contracts`.
 *
 * @param contract The parsed contract.
 * @returns The view model.
 */
export function toContractView(contract: ContractResponse): ContractView {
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

/**
 * Maps `GET /v1/contracts` and the hubs of `GET /v1/hubs`.
 *
 * @param response The parsed contracts body.
 * @param hubs The parsed hubs body, for the names of the issuers.
 * @returns The snapshot.
 */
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

/**
 * Maps one page of `GET /v1/contracts/:contractId/leaderboard`.
 *
 * @param response The parsed body.
 * @returns The page.
 */
export function toLeaderboardPage(response: ContractLeaderboardResponse): LeaderboardPage {
  return {
    totalContributors: response.total_contributors,
    rows: response.entries.map(toLeaderboardRow),
    nextCursor: response.next_cursor,
  }
}

/**
 * The week as the delivery pricing of `@beltwork/domain` reads it. The browser does not know
 * whether the next week was created; for the current week it is not, until its `closesAt`.
 *
 * @param week The week.
 * @returns The domain's week.
 */
export function deliveryWeekOf(week: ContractWeekView): DeliveryWeek {
  return {
    opensAt: week.opensAtMs,
    closesAt: week.closesAtMs,
    path: week.path,
    hasSuccessor: false,
  }
}
