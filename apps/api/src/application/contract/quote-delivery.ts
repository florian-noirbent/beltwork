import type { DeliveryQuoteResponse } from '@beltwork/contracts'
import { deliveryAllowed, type DeliveryLine } from '@beltwork/domain'
import type { ContractRepository } from '../ports/contract-repository.js'
import type { TradeTripQueries } from '../ports/trade-trips.js'
import type { Transactions } from '../ports/transactions.js'
import type { DeliveryConfig } from './delivery-config.js'
import { ContractError } from './delivery-errors.js'
import { toDeliveryQuoteResponse } from './delivery-responses.js'
import { quoteDeliveryFor, readDeliveryTarget } from './delivery-target.js'

type QuoteDeliveryDeps<TTx> = {
  readonly transactions: Transactions<TTx>
  readonly contractRepository: ContractRepository<TTx>
  readonly tradeTrips: Pick<TradeTripQueries<TTx>, 'findTradingStation'>
  readonly config: DeliveryConfig
}

type QuoteDeliveryInput = {
  readonly playerId: string
  readonly at: number
  readonly lines: readonly DeliveryLine[]
}

/**
 * Prices delivery lines as a commit now would, without a lock or a write. It does not settle the
 * station, and the commit checks its freighters, cargo and inventory.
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
