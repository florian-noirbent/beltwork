import {
  CONTRACT_LEADERBOARD_TOP,
  type ContractResponse,
  type ContractsResponse,
  type LeaderboardEntry as LeaderboardEntryResponse,
} from '@beltwork/contracts'
import {
  closestApproach,
  deliveryAllowed,
  lastDeliveryInstant,
  reputationBonusPlaces,
  weekOf,
} from '@beltwork/domain'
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

type ListContractsDeps<TTx> = ContractWeekDeps<TTx> & {
  readonly tradeTrips: Pick<TradeTripQueries<TTx>, 'findTradingStation'>
  readonly config: DeliveryConfig
}

type ListContractsInput = {
  readonly playerId: string
  readonly now: number
  /** Any instant of the wanted week, or `null` for the current one. */
  readonly weekOf: number | null
}

/**
 * The current week is created when it has no row yet. A past week is only read, and a later week is
 * never shown. The gate is the stored Trade Dock level: the route does not settle the station.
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
      input.now,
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
      })
    }
    return {
      station,
      details,
      reputation: await deps.playerReputations.find(tx, input.playerId),
    }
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
      isCurrent && read.station !== null
        ? stationReach(week, read.station, deps.config, input.now)
        : null,
    delivery_gate: {
      min_trade_dock_level: deps.config.minTradeDockLevel,
      trade_dock_level: tradeDockLevel,
      station_may_deliver: deliveryAllowed(tradeDockLevel, deps.config.minTradeDockLevel),
    },
    reputation: read.reputation,
    reputation_bonus_permille: deps.config.weeks.reputationBonus.bonusPermille,
    contracts: read.details.map(({ contract, board, contribution }): ContractResponse => ({
      ...contractTerms(contract),
      contribution:
        contribution === null
          ? null
          : {
              rank: contribution.rank,
              units: contribution.units,
              reached_at: new Date(contribution.reachedAt).toISOString(),
              reputation_bonus: contribution.reputationBonus,
            },
      total_contributors: board.totalContributors,
      reputation_bonus_places: reputationBonusPlaces(
        board.totalContributors,
        deps.config.weeks.reputationBonus,
      ),
      leaderboard_top: board.entries.map((entry) =>
        toLeaderboardEntryResponse(entry, input.playerId),
      ),
    })),
  }
}

function stationReach(
  week: StoredContractWeek,
  station: TradingStation,
  config: DeliveryConfig,
  now: number,
): NonNullable<ContractsResponse['station']> {
  const speedUnitsPerMin = deliveryFreighter(config, station, now).speedUnitsPerMin
  const last = lastDeliveryInstant(week.path, week, station.position, speedUnitsPerMin)
  return {
    position: { x: station.position.x, y: station.position.y },
    freighter_speed_units_per_min: speedUnitsPerMin,
    last_delivery_at: last === null ? null : new Date(last).toISOString(),
    closest_approach_at: new Date(closestApproach(week.path, week, station.position)).toISOString(),
  }
}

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
    reputation_bonus: entry.reputationBonus,
    is_own: entry.playerId === callerId,
  }
}
