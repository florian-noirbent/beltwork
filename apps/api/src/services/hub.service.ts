import type {
  HubPriceHistoryRange,
  HubPriceHistoryResponse,
  HubsResponse,
} from '@beltwork/contracts'
import type { BootstrapHubsDeps } from '../application/hub/bootstrap-hubs.js'
import { readHubMarket } from '../application/hub/hub-market.js'
import { readHubPriceHistory } from '../application/hub/price-history.js'
import type { HubPriceHistory } from '../application/ports/hub-price-history.js'
import type { Tx } from '../db/client.js'
import { DrizzleHubRepository } from '../infra/hub.repository.js'
import { DrizzleTradeTripQueries } from '../infra/trade-trip-queries.js'
import { DrizzleTransactions } from '../infra/transactions.js'
import type { AppServices } from '../types/api.js'

type HubPorts = BootstrapHubsDeps<Tx> & { hubPriceHistory: HubPriceHistory<Tx> }

export function hubPorts(services: Pick<AppServices, 'db'>): HubPorts {
  const repository = new DrizzleHubRepository()
  return {
    transactions: new DrizzleTransactions(services.db),
    hubRepository: repository,
    hubPriceHistory: repository,
  }
}

/** Reads without a lock and does not settle the station. */
export function getHubMarketForPlayer(
  services: Pick<AppServices, 'db' | 'catalog' | 'tradeDock' | 'stationRules' | 'clock'>,
  playerId: string,
): Promise<HubsResponse> {
  return readHubMarket(
    { ...hubPorts(services), tradeTrips: new DrizzleTradeTripQueries() },
    {
      hubs: services.catalog.config.hubs,
      tradeDock: services.tradeDock,
      vip: services.stationRules.vip,
      playerId,
      now: services.clock.now(),
    },
  )
}

export function getHubPriceHistory(
  services: Pick<AppServices, 'db' | 'catalog' | 'clock'>,
  hubId: string,
  resourceId: string,
  range: HubPriceHistoryRange,
): Promise<HubPriceHistoryResponse> {
  return readHubPriceHistory(hubPorts(services), {
    hubs: services.catalog.config.hubs,
    hubId,
    resourceId,
    range,
    now: services.clock.now(),
  })
}
