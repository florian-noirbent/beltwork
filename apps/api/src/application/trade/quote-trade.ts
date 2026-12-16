import type { TradeQuoteResponse } from '@beltwork/contracts'
import { quoteTrip, saleCommissionRate, tradeTripLegMs, type TradeLine } from '@beltwork/domain'
import { hubStateOf } from '../hub/hub-commodities.js'
import type { HubRepository } from '../ports/hub-repository.js'
import type { TradeTripQueries } from '../ports/trade-trips.js'
import type { Transactions } from '../ports/transactions.js'
import { requireConfiguredHub, type TradeConfig } from './trade-config.js'
import { hubRefusalError, TradeError } from './trade-errors.js'
import { toTradeQuoteResponse } from './trade-responses.js'

/** What `quoteTrade` needs: a transaction runner, the hub state, the station reads and the config. */
export type QuoteTradeDeps<TTx> = {
  readonly transactions: Transactions<TTx>
  readonly hubRepository: HubRepository<TTx>
  readonly tradeTrips: TradeTripQueries<TTx>
  readonly config: TradeConfig
}

/** A quote request: the player, the hub and the lines, without limits (a quote binds nobody). */
export type QuoteTradeInput = {
  readonly playerId: string
  readonly hubId: string
  readonly lines: readonly TradeLine[]
}

/**
 * `POST /v1/hubs/:hubId/quotes`: prices exact lines at a hub for the player's station, as the commit
 * would price them now (ADR-0009, section 3), with the commission rate of the station's Trade Dock
 * level (the floor `min_commission_rate` applied) and the leg of a trip from the station.
 *
 * It reads the station's position and Trade Dock level and the hub's commodity rows in one
 * transaction, without a lock, and writes nothing: it never waits for a trade and binds nobody. The
 * same stock and lines always give the same quote, so it stays exact for as long as nobody trades
 * these commodities at this hub, however far the clock moves (D21). It does not settle the station:
 * a Trade Dock whose construction or upgrade finished after the station's last settle counts from
 * that settle on. The station's freighters, cargo, inventory, storage and wallet are checked by the
 * commit, not here.
 *
 * @param deps Ports and config.
 * @param input Player, hub and lines.
 * @returns The quote.
 * @throws TradeError `hub_not_found` for a hub that is not in the config, `station_not_found`,
 *   `trade_dock_required` for a station without a built Trade Dock and `commodity_not_traded`;
 *   ApiError `hub_stock_limit` with the largest quantity of each line that does not fit.
 */
export async function quoteTrade<TTx>(
  deps: QuoteTradeDeps<TTx>,
  input: QuoteTradeInput,
): Promise<TradeQuoteResponse> {
  const hub = requireConfiguredHub(deps.config, input.hubId)
  const { station, stored } = await deps.transactions.run(async (tx) => ({
    station: await deps.tradeTrips.findTradingStation(
      tx,
      input.playerId,
      deps.config.tradeDock.buildingType,
    ),
    stored: await deps.hubRepository.listCommodities(tx, input.hubId),
  }))
  if (station === null) {
    throw new TradeError('station_not_found')
  }
  if (station.tradeDockLevel === 0) {
    throw new TradeError('trade_dock_required')
  }

  const hubState = hubStateOf(hub, stored)
  const commissionRate = saleCommissionRate(deps.config.tradeDock, station.tradeDockLevel)
  const result = quoteTrip(hubState, input.lines, commissionRate)
  if (!result.ok) {
    throw hubRefusalError(result.refusal, input.lines)
  }
  return toTradeQuoteResponse(result.quote, {
    hubId: hub.id,
    hub: hubState,
    commissionRate,
    legMs: tradeTripLegMs(station.position, hub, deps.config.tradeDock.freighter),
  })
}
