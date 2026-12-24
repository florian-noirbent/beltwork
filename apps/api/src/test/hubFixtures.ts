import { quoteTrip, type QuotedTradeLine, type TradeLine } from '@beltwork/domain'
import { bootstrapHubs, type BootstrapHubsReport } from '../application/hub/bootstrap-hubs.js'
import { hubStateOf, type HubConfig, type HubsConfig } from '../application/hub/hub-commodities.js'
import { db } from '../db/client.js'
import { hubPorts } from '../services/hub.service.js'
import { testGameCatalog } from './testGameConfig.js'

export const testHubsConfig: HubsConfig = testGameCatalog.config.hubs

export function bootstrapTestHubs(
  hubs: HubsConfig = testHubsConfig,
  effectiveAt = new Date('2026-12-15T10:00:00.000Z'),
): Promise<BootstrapHubsReport> {
  return bootstrapHubs(hubPorts({ db }), { hubs, effectiveAt })
}

/** One commodity of one hub has other values. */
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
 * Moves the hub state as the trip commit does, under the hub lock. It moves no goods and no
 * credits.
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
