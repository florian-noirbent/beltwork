import { spotPrice } from '@beltwork/domain'
import type { HubRepository, HubTradeRecord } from '../ports/hub-repository.js'
import type { Transactions } from '../ports/transactions.js'
import { configuredHubParameters, sameHubParameters, type HubsConfig } from './hub-commodities.js'

/** What `bootstrapHubs` needs: a transaction runner and the hub repository. */
export type BootstrapHubsDeps<TTx> = {
  transactions: Transactions<TTx>
  hubRepository: HubRepository<TTx>
}

/** What `bootstrapHubs` brings the hub state to. */
export type BootstrapHubsInput = {
  /** `gameconfig/hubs.json`. */
  hubs: HubsConfig
  /** Effective time of the run, stored on the `retune` rows it writes. */
  effectiveAt: Date
}

/** One commodity whose parameters a run changed. */
export type RetunedHubCommodity = {
  hubId: string
  resourceId: string
  /** The spot price at the unchanged stock under the old parameters, and under the new ones. */
  spotPriceBefore: number
  spotPriceAfter: number
}

/** Outcome of `bootstrapHubs`. */
export type BootstrapHubsReport = {
  /** Config ids of the hubs this run created, with their account. */
  createdHubs: string[]
  /** Number of commodity rows this run created, each at its `target_stock`. */
  createdCommodities: number
  /** The commodities whose stored parameters this run replaced. */
  retunedCommodities: RetunedHubCommodity[]
}

/**
 * Brings the hub state in line with `hubs.json`, the hub step of the world bootstrap (ADR-0009,
 * sections 1 and 4). For each configured hub, in one transaction of its own:
 *
 * 1. create the hub row and its `hub` ledger account when they are missing (`ensureHub`);
 * 2. take the hub lock (`withHubLock`): the transaction holds no station lock, and locks no other
 *    hub, so it stands first in the lock order of ADR-0003;
 * 3. read the stored commodities of the hub under the lock;
 * 4. insert each configured commodity that is missing, with its stock at `target_stock`;
 * 5. for each stored commodity whose parameters differ from the config, store the new parameters,
 *    leave the stock as it is, and append one `retune` row to `hub_trades` with the spot price at
 *    that stock before and after and the parameters it replaced.
 *
 * It never changes a stock and never deletes anything: a hub or a commodity removed from the config
 * keeps its rows and is no longer traded. Running it again with the same config changes nothing, and
 * two runs at once serialize on the hub row, so the second finds the work done.
 *
 * @param deps Transaction runner and hub repository.
 * @param input The config and the effective time of the run.
 * @returns What the run created and retuned.
 * @throws Error when a hub row cannot be locked right after it was ensured, which only a concurrent
 *   deletion could cause.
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

/**
 * One-line summary of the hub step, for command-line output.
 *
 * @param report Outcome of `bootstrapHubs`.
 * @returns For example `Hubs: created 2 hubs and 15 commodities, retuned 0 commodities.`
 */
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
