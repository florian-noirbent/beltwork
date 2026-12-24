import { spotPrice } from '@beltwork/domain'
import type { HubRepository, HubTradeRecord } from '../ports/hub-repository.js'
import type { Transactions } from '../ports/transactions.js'
import { configuredHubParameters, sameHubParameters, type HubsConfig } from './hub-commodities.js'

export type BootstrapHubsDeps<TTx> = {
  transactions: Transactions<TTx>
  hubRepository: HubRepository<TTx>
}

type BootstrapHubsInput = {
  hubs: HubsConfig
  effectiveAt: Date
}

type RetunedHubCommodity = {
  hubId: string
  resourceId: string
  /** At the unchanged stock. */
  spotPriceBefore: number
  spotPriceAfter: number
}

export type BootstrapHubsReport = {
  createdHubs: string[]
  createdCommodities: number
  retunedCommodities: RetunedHubCommodity[]
}

/**
 * Brings the hub state in line with `hubs.json` (ADR-0009, sections 1 and 4), one transaction per
 * hub under its lock. It creates what is missing and retunes changed parameters. It never changes a
 * stock and never deletes: a hub or a commodity removed from the config keeps its rows and is no
 * longer traded.
 */
export async function bootstrapHubs<TTx>(
  deps: BootstrapHubsDeps<TTx>,
  input: BootstrapHubsInput,
): Promise<BootstrapHubsReport> {
  const report: BootstrapHubsReport = {
    createdHubs: [],
    createdCommodities: 0,
    retunedCommodities: [],
  }

  for (const hub of input.hubs.hubs) {
    await deps.transactions.run(async (tx) => {
      const { hubRepository } = deps
      if (await hubRepository.ensureHub(tx, hub.id)) {
        report.createdHubs.push(hub.id)
      }
      if (!(await hubRepository.lockHub(tx, hub.id))) {
        throw new Error(`hub ${hub.id} vanished while the world bootstrap was creating it`)
      }

      const stored = new Map(
        (await hubRepository.listCommodities(tx, hub.id)).map((commodity) => [
          commodity.resourceId,
          commodity,
        ]),
      )
      const retunes: HubTradeRecord[] = []
      for (const { resourceId, parameters } of configuredHubParameters(input.hubs, hub)) {
        const existing = stored.get(resourceId)
        if (existing === undefined) {
          await hubRepository.insertCommodity(tx, {
            hubId: hub.id,
            resourceId,
            stock: parameters.targetStock,
            parameters,
          })
          report.createdCommodities += 1
          continue
        }
        if (sameHubParameters(existing.parameters, parameters)) {
          continue
        }

        const retuned: RetunedHubCommodity = {
          hubId: hub.id,
          resourceId,
          spotPriceBefore: spotPrice(existing.parameters, existing.stock),
          spotPriceAfter: spotPrice(parameters, existing.stock),
        }
        await hubRepository.updateParameters(tx, hub.id, resourceId, parameters)
        retunes.push({
          hubId: hub.id,
          resourceId,
          kind: 'retune',
          quantity: 0,
          totalCredits: 0,
          stockAfter: existing.stock,
          spotPriceBefore: retuned.spotPriceBefore,
          spotPriceAfter: retuned.spotPriceAfter,
          previousParameters: existing.parameters,
          occurredAt: input.effectiveAt,
        })
        report.retunedCommodities.push(retuned)
      }
      await hubRepository.appendTrades(tx, retunes)
    })
  }

  return report
}

export function describeBootstrapHubsReport(report: BootstrapHubsReport): string {
  const { createdHubs, createdCommodities, retunedCommodities } = report
  if (createdHubs.length === 0 && createdCommodities === 0 && retunedCommodities.length === 0) {
    return 'Hubs: nothing to create or retune.'
  }
  const retuned = retunedCommodities.map(({ hubId, resourceId }) => `${hubId}/${resourceId}`)
  return [
    `Hubs: created ${plural(createdHubs.length, 'hub')} and ${plural(createdCommodities, 'commodity', 'commodities')}`,
    `retuned ${plural(retuned.length, 'commodity', 'commodities')}${retuned.length > 0 ? ` (${retuned.join(', ')})` : ''}.`,
  ].join(', ')
}

function plural(count: number, one: string, many = `${one}s`): string {
  return `${count} ${count === 1 ? one : many}`
}
