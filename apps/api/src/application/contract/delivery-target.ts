import {
  isDeliveryLine,
  quoteDeliveryTrip,
  type ContractState,
  type DeliveryCargoLine,
  type DeliveryLine,
  type DeliveryTripQuote,
  type Point,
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
 * What a delivery request is aimed at: the contracts it names and the contract week they belong
 * to, read without a lock. A contract's week and resource never change, so what the quote and the
 * commit read here before the cycler lock stays true under it. Only the progress of the contracts
 * and the existence of the next week can change, and the commit reads both again under the lock.
 */
export interface DeliveryTarget {
  /** The week of the named contracts, with its stored path. */
  readonly week: StoredContractWeek
  /** The named contracts, by id. */
  readonly contracts: ReadonlyMap<string, StoredContract>
  /** The goods of each line, in the request's order: its contract's resource and its quantity. */
  readonly cargo: readonly DeliveryCargoLine[]
}

/**
 * Reads the contracts that the lines of a delivery request name, and their week. A trip delivers
 * to the contracts of one week: the week of the first line's contract.
 *
 * @param repository The contract reads.
 * @param tx Transaction of the caller.
 * @param lines The delivery lines, at least one, each contract at most once (the request schema
 *   refuses a contract named twice).
 * @returns The week, the contracts and the goods of each line.
 * @throws ContractError `contract_not_found` when a contract does not exist or belongs to another
 *   week than the first line's (ADR-0011, section 7: every contract named belongs to the trip's
 *   week); ApiError `invalid_payload` when two lines name contracts that ask for the same resource,
 *   which a trip carries at most once and which `quoteDeliveryTrip` would refuse as input it must
 *   never get.
 */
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

/**
 * Prices and checks a delivery trip with `quoteDeliveryTrip` for a departure from a station at an
 * instant, on the contracts' progress and the week's successor as the caller read them.
 *
 * @param target The week and the contracts, with the progress to check against.
 * @param hasSuccessor Whether the week after the target's week has a row.
 * @param lines The delivery lines of the request.
 * @param station The station's position.
 * @param config The delivery config, for the freighter's speed.
 * @param at The departure, whole milliseconds.
 * @returns The quote.
 * @throws ApiError of the refusal (`deliveryRefusalError`).
 */
export function quoteDeliveryFor(
  target: DeliveryTarget,
  hasSuccessor: boolean,
  lines: readonly DeliveryLine[],
  station: Point,
  config: DeliveryConfig,
  at: number,
): DeliveryTripQuote {
  const result = quoteDeliveryTrip(
    { ...target.week, hasSuccessor },
    contractStates(target.contracts),
    lines,
    station,
    deliveryFreighter(config),
    at,
  )
  if (!result.ok) {
    throw deliveryRefusalError(result.refusal, lines)
  }
  return result.quote
}

/** The contracts in the form `quoteDeliveryTrip` reads. */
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

/**
 * The delivery lines of a trip to the cycler, or the refusal of a request that mixes in a trade
 * line (ADR-0011, section 7). It runs before anything is read, so the refusal changes no row.
 *
 * @param lines The request's lines.
 * @returns The delivery lines, in the request's order.
 * @throws ContractError `trip_mixed_destination` when a line is a sale or a purchase.
 */
export function requireDeliveryLines(lines: readonly TripLine[]): DeliveryLine[] {
  const deliveries = lines.filter(isDeliveryLine)
  if (deliveries.length !== lines.length) {
    throw new ContractError('trip_mixed_destination')
  }
  return deliveries
}
