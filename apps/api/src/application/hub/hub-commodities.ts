import type { HubState } from '@beltwork/domain'
import {
  resolveHubCommodityPricing,
  type GameCatalog,
  type HubCommodityPricing,
} from '@beltwork/game-config'
import type { StoredHubCommodity, StoredHubParameters } from '../ports/hub-repository.js'

export type HubsConfig = GameCatalog['config']['hubs']

export type HubConfig = HubsConfig['hubs'][number]

/** With the defaults applied. */
export function hubParametersFromConfig(pricing: HubCommodityPricing): StoredHubParameters {
  return {
    targetStock: pricing.target_stock,
    maxStock: pricing.max_stock,
    basePrice: pricing.base_price,
    elasticity: pricing.elasticity,
    spread: pricing.spread,
    hubBuys: pricing.hub_buys,
  }
}

export function configuredHubParameters(
  hubs: HubsConfig,
  hub: HubConfig,
): { readonly resourceId: string; readonly parameters: StoredHubParameters }[] {
  return hub.commodities.map((commodity) => ({
    resourceId: commodity.resource_id,
    parameters: hubParametersFromConfig(resolveHubCommodityPricing(hubs.defaults, commodity)),
  }))
}

/** A change of any of them is a retune (ADR-0009, section 4). */
export function sameHubParameters(left: StoredHubParameters, right: StoredHubParameters): boolean {
  return (
    left.targetStock === right.targetStock &&
    left.maxStock === right.maxStock &&
    left.basePrice === right.basePrice &&
    left.elasticity === right.elasticity &&
    left.spread === right.spread &&
    left.hubBuys === right.hubBuys
  )
}

/**
 * The commodities that the config lists and the bootstrap has stored, in the order of the config.
 */
export function tradedHubCommodities(
  hub: HubConfig,
  stored: readonly StoredHubCommodity[],
): StoredHubCommodity[] {
  const byResource = new Map(
    stored
      .filter((commodity) => commodity.hubId === hub.id)
      .map((commodity) => [commodity.resourceId, commodity]),
  )
  return hub.commodities.flatMap((commodity) => byResource.get(commodity.resource_id) ?? [])
}

export function hubStateOf(hub: HubConfig, stored: readonly StoredHubCommodity[]): HubState {
  return new Map(
    tradedHubCommodities(hub, stored).map((commodity) => [
      commodity.resourceId,
      { parameters: commodity.parameters, stock: commodity.stock },
    ]),
  )
}
