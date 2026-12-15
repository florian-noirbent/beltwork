import type { HubState } from '@beltwork/domain'
import {
  resolveHubCommodityPricing,
  type GameCatalog,
  type HubCommodityPricing,
} from '@beltwork/game-config'
import type { StoredHubCommodity, StoredHubParameters } from '../ports/hub-repository.js'

/** `hubs.json` as the catalog holds it. */
export type HubsConfig = GameCatalog['config']['hubs']

/** One hub of `hubs.json`. */
export type HubConfig = HubsConfig['hubs'][number]

/**
 * Turns the config parameters of a commodity, defaults applied, into the parameters the domain
 * prices with and the hub state stores.
 *
 * @param pricing Output of `resolveHubCommodityPricing`.
 * @returns The same values under the domain's names, `hubBuys` included.
 */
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

/**
 * The configured parameters of every commodity of a hub, in the order of the config.
 *
 * @param hubs `hubs.json`, for its defaults.
 * @param hub One hub of it.
 * @returns Resource id and parameters of each commodity the hub lists.
 */
export function configuredHubParameters(
  hubs: HubsConfig,
  hub: HubConfig,
): { readonly resourceId: string; readonly parameters: StoredHubParameters }[] {
  return hub.commodities.map((commodity) => ({
    resourceId: commodity.resource_id,
    parameters: hubParametersFromConfig(resolveHubCommodityPricing(hubs.defaults, commodity)),
  }))
}

/**
 * Whether two sets of stored parameters are equal, value by value. A change of any of them,
 * `hubBuys` included, is a retune (ADR-0009, section 4).
 *
 * @param left One set.
 * @param right The other.
 * @returns `true` when every value is the same.
 */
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
 * The commodities a hub trades now: those that the config lists for it and that the world
 * bootstrap has stored, in the order of the config, each with its stored stock and the parameters
 * last applied. A stored commodity that the config no longer lists is not traded, and its stock
 * stays as it is; a listed one that is not stored yet is not traded until the next bootstrap.
 *
 * @param hub The hub's config.
 * @param stored The stored commodities of this hub (other hubs' rows are ignored).
 * @returns The traded commodities.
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

/**
 * The state of a hub as the domain prices it (`quoteTrip`): its traded commodities by resource id.
 *
 * @param hub The hub's config.
 * @param stored The stored commodities of this hub.
 * @returns The domain's `HubState`.
 */
export function hubStateOf(hub: HubConfig, stored: readonly StoredHubCommodity[]): HubState {
  return new Map(
    tradedHubCommodities(hub, stored).map((commodity) => [
      commodity.resourceId,
      { parameters: commodity.parameters, stock: commodity.stock },
    ]),
  )
}
