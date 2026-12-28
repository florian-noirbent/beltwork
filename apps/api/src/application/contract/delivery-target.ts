import {
  isDeliveryLine,
  quoteDeliveryTrip,
  type ContractState,
  type DeliveryCargoLine,
  type DeliveryLine,
  type DeliveryTripQuote,
  type StationState,
  type TripLine,
} from '@beltwork/domain'
import { ApiError } from '../../errors/api-error.js'
import type {
  ContractRepository,
  StoredContract,
  StoredContractWeek,
} from '../ports/contract-repository.js'
import { deliveryFreighter, type DeliveryConfig } from './delivery-config.js'
import { ContractError, deliveryRefusalError } from './delivery-errors.js'

/**
 * Read without a lock. The week and the resource of a contract never change, so only the progress
 * and the next week must be read again under the cycler lock.
 */
export interface DeliveryTarget {
  readonly week: StoredContractWeek
  readonly contracts: ReadonlyMap<string, StoredContract>
  readonly cargo: readonly DeliveryCargoLine[]
}

/** All contracts of a trip belong to the week of the first line's contract. */
export async function readDeliveryTarget<TTx>(
  repository: ContractRepository<TTx>,
  tx: TTx,
  lines: readonly DeliveryLine[],
): Promise<DeliveryTarget> {
  const contracts = await repository.findContracts(
    tx,
    lines.map((line) => line.contractId),
  )
  const named = lines.map((line) => contracts.get(line.contractId))
  const weekId = named[0]?.contractWeekId
  if (weekId === undefined || named.some((contract) => contract?.contractWeekId !== weekId)) {
    throw new ContractError('contract_not_found')
  }
  const resources = named.map((contract) => contract!.resourceId)
  const repeated = resources.findIndex((resource, index) => resources.indexOf(resource) < index)
  if (repeated >= 0) {
    throw new ApiError('invalid_payload', [
      {
        message: `contract ${lines[repeated].contractId} asks for ${resources[repeated]}, which another line of the trip delivers already: a trip carries a resource at most once`,
        path: ['lines', repeated, 'contract_id'],
      },
    ])
  }
  const week = await repository.findWeekById(tx, weekId)
  if (week === null) {
    throw new Error(`contract week ${weekId} of a stored contract has no row`)
  }
  return {
    week,
    contracts,
    cargo: lines.map((line, index) => ({ resourceId: resources[index], quantity: line.quantity })),
  }
}

export function quoteDeliveryFor(
  target: DeliveryTarget,
  hasSuccessor: boolean,
  lines: readonly DeliveryLine[],
  station: Pick<StationState, 'position' | 'vipUntil'>,
  config: DeliveryConfig,
  at: number,
): DeliveryTripQuote {
  const result = quoteDeliveryTrip(
    { ...target.week, hasSuccessor },
    contractStates(target.contracts),
    lines,
    station.position,
    deliveryFreighter(config, station, at),
    at,
  )
  if (!result.ok) {
    throw deliveryRefusalError(result.refusal, lines)
  }
  return result.quote
}

function contractStates(
  contracts: ReadonlyMap<string, StoredContract>,
): ReadonlyMap<string, ContractState> {
  return new Map(
    [...contracts.values()].map((contract) => [
      contract.id,
      {
        id: contract.id,
        resourceId: contract.resourceId,
        rewardPerUnit: contract.rewardPerUnit,
        demandUnits: contract.demandUnits,
        committedUnits: contract.committedUnits,
      },
    ]),
  )
}

/** Runs before anything is read, so the refusal changes no row. */
export function requireDeliveryLines(lines: readonly TripLine[]): DeliveryLine[] {
  const deliveries = lines.filter(isDeliveryLine)
  if (deliveries.length !== lines.length) {
    throw new ContractError('trip_mixed_destination')
  }
  return deliveries
}
