import type {
  HubPriceHistoryRange,
  HubPriceHistoryResponse,
  HubsResponse,
} from '@beltwork/contracts'
import { eq } from 'drizzle-orm'
import type { BootstrapHubsDeps } from '../application/hub/bootstrap-hubs.js'
import { readHubMarket } from '../application/hub/hub-market.js'
import { readHubPriceHistory } from '../application/hub/price-history.js'
import type { HubPriceHistory } from '../application/ports/hub-price-history.js'
import type { Tx } from '../db/client.js'
import { stations } from '../db/schema.js'
import { DrizzleHubRepository } from '../infra/hub.repository.js'
import { DrizzleTransactions } from '../infra/transactions.js'
import type { AppServices } from '../types/api.js'

/** The ports of the hub use cases: those of the bootstrap and the reads of the hub history. */
export type HubPorts = BootstrapHubsDeps<Tx> & { hubPriceHistory: HubPriceHistory<Tx> }

/**
 * Builds the Drizzle adapters that the hub use cases of `application/hub` run on: transactions of
 * `services.db`, and one `DrizzleHubRepository` as the hub repository and the hub history. All are
 * stateless.
 *
 * @param services The database.
 * @returns The transaction runner, the hub repository and the hub history.
 */
export function hubPorts(services: Pick<AppServices, 'db'>): HubPorts {
  const repository = new DrizzleHubRepository()
  return {
    transactions: new DrizzleTransactions(services.db),
    hubRepository: repository,
    hubPriceHistory: repository,
  }
}

/**
 * `GET /v1/hubs` for a player: the hubs with their estimates and the market statistics of the 24
 * hours before the clock time (`readHubMarket`), and the distance from the player's station. It
 * reads the station's position and the hub commodities without a lock and writes nothing; it does
 * not settle the station, whose position never changes.
 *
 * @param services Database, game config and clock.
 * @param playerId The reader.
 * @returns The response body.
 */
export async function getHubMarketForPlayer(
  services: Pick<AppServices, 'db' | 'catalog' | 'clock'>,
  playerId: string,
): Promise<HubsResponse> {
  const [station] = await services.db
    .select({ x: stations.x, y: stations.y })
    .from(stations)
    .where(eq(stations.playerId, playerId))
    .limit(1)
  return readHubMarket(hubPorts(services), {
    hubs: services.catalog.config.hubs,
    stationPosition: station ?? null,
    now: services.clock.now(),
  })
}

/**
 * `GET /v1/hubs/:hubId/commodities/:resource/history` (`readHubPriceHistory`), over the range that
 * ends at the clock time. It does not depend on the player.
 *
 * @param services Database, game config and clock.
 * @param hubId The hub of the path.
 * @param resourceId The commodity of the path.
 * @param range The range of the query.
 * @returns The response body.
 */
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
