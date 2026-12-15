import type { HubsResponse } from '@beltwork/contracts'
import { eq } from 'drizzle-orm'
import type { BootstrapHubsDeps } from '../application/hub/bootstrap-hubs.js'
import { readHubMarket } from '../application/hub/hub-market.js'
import type { Tx } from '../db/client.js'
import { stations } from '../db/schema.js'
import { DrizzleHubRepository } from '../infra/hub.repository.js'
import { DrizzleTransactions } from '../infra/transactions.js'
import type { AppServices } from '../types/api.js'

/**
 * Builds the Drizzle adapters that the hub use cases of `application/hub` run on: transactions of
 * `services.db` and the hub repository. Both are stateless.
 *
 * @param services The database.
 * @returns The transaction runner and the hub repository.
 */
export function hubPorts(services: Pick<AppServices, 'db'>): BootstrapHubsDeps<Tx> {
  return {
    transactions: new DrizzleTransactions(services.db),
    hubRepository: new DrizzleHubRepository(),
  }
}

/**
 * `GET /v1/hubs` for a player: the hubs with their estimates (`readHubMarket`) and the distance from
 * the player's station. It reads the station's position and the hub commodities without a lock and
 * writes nothing; it does not settle the station, whose position never changes.
 *
 * @param services Database and game config.
 * @param playerId The reader.
 * @returns The response body.
 */
export async function getHubMarketForPlayer(
  services: Pick<AppServices, 'db' | 'catalog'>,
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
  })
}
