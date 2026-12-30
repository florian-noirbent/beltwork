import type { TradeQuoteResponse } from '@beltwork/contracts'
import {
  launchedCraft,
  quoteTrip,
  saleCommissionRate,
  tradeTripLegMs,
  type TradeLine,
} from '@beltwork/domain'
import { hubStateOf } from '../hub/hub-commodities.js'
import type { HubRepository } from '../ports/hub-repository.js'
import type { TradeTripQueries } from '../ports/trade-trips.js'
import type { Transactions } from '../ports/transactions.js'
import { requireConfiguredHub, type TradeConfig } from './trade-config.js'
import { hubRefusalError, TradeError } from './trade-errors.js'
import { toTradeQuoteResponse } from './trade-responses.js'

type QuoteTradeDeps<TTx> = {
  readonly transactions: Transactions<TTx>
  readonly hubRepository: HubRepository<TTx>
  readonly tradeTrips: TradeTripQueries<TTx>
  readonly config: TradeConfig
}

type QuoteTradeInput = {
  readonly playerId: string
  readonly at: number
  readonly hubId: string
  readonly lines: readonly TradeLine[]
}

/**
 * Prices lines as the commit would now (ADR-0009, section 3), without a lock or a write. It does
 * not settle the station, and the commit checks its freighters, cargo, inventory, storage and
 * wallet.
 */
export async function quoteTrade<TTx>(
  deps: QuoteTradeDeps<TTx>,
  input: QuoteTradeInput,
): Promise<TradeQuoteResponse> {
  const hub = requireConfiguredHub(deps.config, input.hubId)
  const read = await deps.transactions.run(async (tx) => {
    const station = await deps.tradeTrips.findTradingStation(
      tx,
      input.playerId,
      deps.config.tradeDock.buildingType,
      input.at,
    )
    if (station === null) {
      return null
    }
    return {
      station,
      stored: await deps.hubRepository.listCommodities(tx, input.hubId),
    }
  })
  if (read === null) {
    throw new TradeError('station_not_found')
  }
  const { station, stored } = read
  if (station.tradeDockLevel === 0) {
    throw new TradeError('trade_dock_required')
  }

  const { tradeDock, vip } = deps.config
  const hubState = hubStateOf(hub, stored)
  const commissionRate = saleCommissionRate(tradeDock, station.tradeDockLevel)
  const result = quoteTrip(hubState, input.lines, commissionRate)
  if (!result.ok) {
    throw hubRefusalError(result.refusal, input.lines)
  }
  return toTradeQuoteResponse(result.quote, {
    hubId: hub.id,
    hub: hubState,
    commissionRate,
    legMs: tradeTripLegMs(
      station.position,
      hub,
      launchedCraft(tradeDock.freighter, station, input.at, vip),
    ),
  })
}
