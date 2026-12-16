import type { DeliveryQuoteResponse } from '@beltwork/contracts'
import { deliveryAllowed, type DeliveryLine } from '@beltwork/domain'
import type { ContractRepository } from '../ports/contract-repository.js'
import type { TradeTripQueries } from '../ports/trade-trips.js'
import type { Transactions } from '../ports/transactions.js'
import type { DeliveryConfig } from './delivery-config.js'
import { ContractError } from './delivery-errors.js'
import { toDeliveryQuoteResponse } from './delivery-responses.js'
import { quoteDeliveryFor, readDeliveryTarget } from './delivery-target.js'

/** What `quoteDelivery` needs: a transaction runner, the contract and station reads, the config. */
export type QuoteDeliveryDeps<TTx> = {
  readonly transactions: Transactions<TTx>
  readonly contractRepository: ContractRepository<TTx>
  readonly tradeTrips: Pick<TradeTripQueries<TTx>, 'findTradingStation'>
  readonly config: DeliveryConfig
}

/** A delivery quote request: the player, the clock time and the delivery lines. */
export type QuoteDeliveryInput = {
  readonly playerId: string
  /** The clock time of the request, whole milliseconds: the departure the quote is for. */
  readonly at: number
  readonly lines: readonly DeliveryLine[]
}

/**
 * `POST /v1/contracts/quotes`: prices delivery lines for the player's station as a commit now would
 * (ADR-0011, section 7): the reward of each line, the units each contract can still take, and the
 * meeting with the week's cycler for a departure at the clock time.
 *
 * It reads the station's position and Trade Dock level, the contracts named, their week and
 * whether the next week exists, in one transaction without a lock, and writes nothing. It does not
 * settle the station, so a Trade Dock upgrade that finished after the station's last settle counts
 * from that settle on, as in the hub quote. The station's freighters, cargo and inventory are
 * checked by the commit, not here. A commit at the same clock time gives the same trip times and,
 * if nobody delivered to these contracts in between, the same rewards.
 *
 * @param deps Ports and config.
 * @param input Player, instant and lines.
 * @returns The quote.
 * @throws ContractError `station_not_found`, `contract_not_found` (`readDeliveryTarget`),
 *   `contract_locked` for a station below the gate, or a refusal of `quoteDeliveryTrip`
 *   (`contract_closed`, `cycler_out_of_reach` and `contract_demand_limit` with their details);
 *   ApiError `invalid_payload` for two contracts of one resource.
 */
export async function quoteDelivery<TTx>(
  deps: QuoteDeliveryDeps<TTx>,
  input: QuoteDeliveryInput,
): Promise<DeliveryQuoteResponse> {
  const { station, target, hasSuccessor } = await deps.transactions.run(async (tx) => {
    const found = await deps.tradeTrips.findTradingStation(
      tx,
      input.playerId,
      deps.config.tradeDock.buildingType,
    )
    if (found === null) {
      throw new ContractError('station_not_found')
    }
    const aimed = await readDeliveryTarget(deps.contractRepository, tx, input.lines)
    return {
      station: found,
      target: aimed,
      hasSuccessor: await deps.contractRepository.hasWeekAfter(tx, aimed.week.opensAt),
    }
  })
  if (!deliveryAllowed(station.tradeDockLevel, deps.config.minTradeDockLevel)) {
    throw new ContractError('contract_locked')
  }
  const quote = quoteDeliveryFor(
    target,
    hasSuccessor,
    input.lines,
    station.position,
    deps.config,
    input.at,
  )
  return toDeliveryQuoteResponse(target, quote)
}
