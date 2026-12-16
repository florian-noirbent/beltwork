import { quoteTrip, type QuotedTradeLine, type TradeLine } from '@beltwork/domain'
import { bootstrapHubs, type BootstrapHubsReport } from '../application/hub/bootstrap-hubs.js'
import { hubStateOf, type HubConfig, type HubsConfig } from '../application/hub/hub-commodities.js'
import { db } from '../db/client.js'
import { hubPorts } from '../services/hub.service.js'
import { testGameCatalog } from './testGameConfig.js'

/** `hubs.json` of the repository. */
export const testHubsConfig: HubsConfig = testGameCatalog.config.hubs

/**
 * Runs the hub step of the world bootstrap on the test database.
 *
 * @param hubs The config to apply. Defaults to the repository's.
 * @param effectiveAt Effective time of the run.
 * @returns The report of the run.
 */
export function bootstrapTestHubs(
  hubs: HubsConfig = testHubsConfig,
  effectiveAt = new Date('2026-12-15T10:00:00.000Z'),
): Promise<BootstrapHubsReport> {
  return bootstrapHubs(hubPorts({ db }), { hubs, effectiveAt })
}

/**
 * A copy of `hubs.json` in which one commodity of one hub has other values.
 *
 * @param hubId Hub of the commodity.
 * @param resourceId Commodity to change.
 * @param change The values to replace.
 * @returns The changed config; the repository's config is not touched.
 */
export function hubsConfigWith(
  hubId: string,
  resourceId: string,
  change: Partial<HubConfig['commodities'][number]>,
): HubsConfig {
  return {
    ...testHubsConfig,
    hubs: testHubsConfig.hubs.map((hub) =>
      hub.id !== hubId
        ? hub
        : {
            ...hub,
            commodities: hub.commodities.map((commodity) =>
              commodity.resource_id === resourceId ? { ...commodity, ...change } : commodity,
            ),
          },
    ),
  }
}

/**
 * Commits trade lines at a hub the way the trip commit of roadmap item `P6-05` moves the hub
 * state: under the hub lock it prices the lines with `quoteTrip` on the stored stocks, stores the new
 * stocks and appends one `hub_trades` row per line. It stands in for that commit in tests; it moves
 * no goods and no credits.
 *
 * @param hubId Hub to trade with.
 * @param lines The lines, each commodity at most once.
 * @param occurredAt Effective time of the commit.
 * @param hubs The config that lists the hub's commodities. Defaults to the repository's.
 * @returns The priced lines.
 * @throws Error when `quoteTrip` refuses the lines.
 */
export function commitTestHubTrade(
  hubId: string,
  lines: readonly TradeLine[],
  occurredAt: Date,
  hubs: HubsConfig = testHubsConfig,
): Promise<readonly QuotedTradeLine[]> {
  const hub = hubs.hubs.find((candidate) => candidate.id === hubId)
  if (!hub) {
    throw new Error(`hub ${hubId} is not configured`)
  }
  const { transactions, hubRepository } = hubPorts({ db })
  return transactions.run(async (tx) => {
    if (!(await hubRepository.lockHub(tx, hubId))) {
      throw new Error(`hub ${hubId} does not exist`)
    }
    const result = quoteTrip(
      hubStateOf(hub, await hubRepository.listCommodities(tx, hubId)),
      lines,
      0,
      // A stand-in for the trades of other players, which moves no player's goods: no guards.
      null,
    )
    if (!result.ok) {
      throw new Error(`trade refused: ${JSON.stringify(result.refusal)}`)
    }
    for (const line of result.quote.lines) {
      await hubRepository.updateStock(tx, hubId, line.resourceId, line.stockAfter)
    }
    await hubRepository.appendTrades(
      tx,
      result.quote.lines.map((line) => ({
        hubId,
        resourceId: line.resourceId,
        kind: line.side,
        quantity: line.quantity,
        totalCredits: line.totalCredits,
        stockAfter: line.stockAfter,
        spotPriceBefore: null,
        spotPriceAfter: line.spotPriceAfter,
        previousParameters: null,
        occurredAt,
      })),
    )
    return result.quote.lines
  })
}
