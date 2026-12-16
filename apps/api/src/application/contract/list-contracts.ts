import {
  CONTRACT_LEADERBOARD_TOP,
  type ContractResponse,
  type ContractsResponse,
  type LeaderboardEntry as LeaderboardEntryResponse,
} from '@beltwork/contracts'
import { closestApproach, deliveryAllowed, lastDeliveryInstant, weekOf } from '@beltwork/domain'
import type {
  LeaderboardEntry,
  StoredContract,
  StoredContractWeek,
} from '../ports/contract-repository.js'
import type { TradeTripQueries, TradingStation } from '../ports/trade-trips.js'
import { currentContractWeek } from './current-contract-week.js'
import { deliveryFreighter, type DeliveryConfig } from './delivery-config.js'
import { ContractError } from './delivery-errors.js'
import type { ContractWeekDeps } from './ensure-contract-week.js'

/** What `listContracts` needs: the creation ports of a week, the station read and the config. */
export type ListContractsDeps<TTx> = ContractWeekDeps<TTx> & {
  readonly tradeTrips: Pick<TradeTripQueries<TTx>, 'findTradingStation'>
  readonly config: DeliveryConfig
}

/** A request of `GET /v1/contracts`. */
export type ListContractsInput = {
  readonly playerId: string
  /** The clock time of the request, whole milliseconds. */
  readonly now: number
  /** Any instant of the wanted week, or `null` for the week of `now`. */
  readonly weekOf: number | null
}

/**
 * `GET /v1/contracts`: a contract week with the path of its cycler and its contracts, as every
 * player may read them (ADR-0011, sections 2, 7, 9 and 12).
 *
 * The week of the clock time is the current week. When it has no row yet, `currentContractWeek`
 * creates it with its cycler and its contracts, in a transaction of its own, before anything else:
 * so the first player who looks opens a week without the worker. A past week is only read, and a
 * later week is never shown. Then one transaction reads, without a lock, the week's contracts, the
 * top of each leaderboard and the caller's contribution, the caller's station and, for the current
 * week, the predecessor of each contract. Nothing is written but the creation of the current week.
 *
 * For the current week and a caller with a station, it also gives the station's position and the
 * freighter's speed, from which a client computes a delivery trip at any instant with `meetCycler`,
 * the station's last instant for a delivery (`lastDeliveryInstant`) and the instant the cycler
 * passes nearest to it (`closestApproach`). The gate is the stored Trade Dock level, as in a quote: the route does not
 * settle the station.
 *
 * @param deps Ports and config.
 * @param input Player, clock time and the wanted week.
 * @returns The week and its contracts.
 * @throws ContractError `contract_week_not_found` for a week after the current one, a past week with
 *   no row, or a current week that a process with a later clock superseded.
 */
export async function listContracts<TTx>(
  deps: ListContractsDeps<TTx>,
  input: ListContractsInput,
): Promise<ContractsResponse> {
  const current = weekOf(input.now)
  const wanted = input.weekOf === null ? current : weekOf(input.weekOf)
  const isCurrent = wanted.opensAt === current.opensAt
  if (wanted.opensAt > current.opensAt) {
    throw new ContractError('contract_week_not_found')
  }
  const week = isCurrent
    ? await currentContractWeek(deps, deps.config.weeks, input.now)
    : await deps.transactions.run((tx) => deps.contractRepository.findWeek(tx, wanted.opensAt))
  if (week === null) {
    throw new ContractError('contract_week_not_found')
  }

  const repository = deps.contractRepository
  const read = await deps.transactions.run(async (tx) => {
    const station = await deps.tradeTrips.findTradingStation(
      tx,
      input.playerId,
      deps.config.tradeDock.buildingType,
    )
    const contracts = await repository.listContracts(tx, week.id)
    const details = []
    for (const contract of contracts) {
      const board = await repository.readLeaderboard(tx, contract.id, {
        offset: 0,
        limit: CONTRACT_LEADERBOARD_TOP,
      })
      details.push({
        contract,
        board,
        contribution: await repository.findContribution(tx, contract.id, input.playerId),
        previous: isCurrent
          ? await repository.findPredecessorContract(tx, contract, week.opensAt)
          : null,
      })
    }
    return { station, details }
  })

  const tradeDockLevel = read.station?.tradeDockLevel ?? 0
  return {
    week: {
      id: week.id,
      opens_at: new Date(week.opensAt).toISOString(),
      closes_at: new Date(week.closesAt).toISOString(),
      current: isCurrent,
      cycler_path: {
        entry: { x: week.path.entry.x, y: week.path.entry.y },
        exit: { x: week.path.exit.x, y: week.path.exit.y },
      },
    },
    station:
      isCurrent && read.station !== null ? stationReach(week, read.station, deps.config) : null,
    delivery_gate: {
      min_trade_dock_level: deps.config.minTradeDockLevel,
      trade_dock_level: tradeDockLevel,
      station_may_deliver: deliveryAllowed(tradeDockLevel, deps.config.minTradeDockLevel),
    },
    contracts: read.details.map(
      ({ contract, board, contribution, previous }): ContractResponse => ({
        ...contractTerms(contract),
        contribution:
          contribution === null
            ? null
            : {
                rank: contribution.rank,
                units: contribution.units,
                reached_at: new Date(contribution.reachedAt).toISOString(),
              },
        total_contributors: board.totalContributors,
        leaderboard_top: board.entries.map((entry) =>
          toLeaderboardEntryResponse(entry, input.playerId),
        ),
        previous:
          previous === null
            ? null
            : {
                reward_per_unit_credits: previous.rewardPerUnit,
                demand_units: previous.demandUnits,
              },
      }),
    ),
  }
}

/**
 * The station's position and freighter speed, its last instant for a delivery and the cycler's
 * closest approach to it.
 */
function stationReach(
  week: StoredContractWeek,
  station: TradingStation,
  config: DeliveryConfig,
): NonNullable<ContractsResponse['station']> {
  const speedUnitsPerMin = deliveryFreighter(config).speedUnitsPerMin
  const last = lastDeliveryInstant(week.path, week, station.position, speedUnitsPerMin)
  return {
    position: { x: station.position.x, y: station.position.y },
    freighter_speed_units_per_min: speedUnitsPerMin,
    last_delivery_at: last === null ? null : new Date(last).toISOString(),
    closest_approach_at: new Date(closestApproach(week.path, week, station.position)).toISOString(),
  }
}

/** The terms and the progress of a contract, as the routes send them. */
function contractTerms(
  contract: StoredContract,
): Pick<
  ContractResponse,
  | 'id'
  | 'hub_id'
  | 'resource_id'
  | 'reward_per_unit_credits'
  | 'demand_units'
  | 'committed_units'
  | 'filled_at'
  | 'budget_credits'
> {
  return {
    id: contract.id,
    hub_id: contract.hubId,
    resource_id: contract.resourceId,
    reward_per_unit_credits: contract.rewardPerUnit,
    demand_units: contract.demandUnits,
    committed_units: contract.committedUnits,
    filled_at: contract.filledAt === null ? null : new Date(contract.filledAt).toISOString(),
    budget_credits: contract.budgetCredits,
  }
}

/**
 * One row of a leaderboard as the contract routes send it.
 *
 * @param entry The stored row.
 * @param callerId The calling player, whose row is marked `is_own`.
 * @returns The row of the response.
 */
export function toLeaderboardEntryResponse(
  entry: LeaderboardEntry,
  callerId: string,
): LeaderboardEntryResponse {
  return {
    rank: entry.rank,
    player_id: entry.playerId,
    display_name: entry.displayName,
    units: entry.units,
    reached_at: new Date(entry.reachedAt).toISOString(),
    is_own: entry.playerId === callerId,
  }
}
