import type { GameConfig } from '../files.js'
import type { GameConfigIssue } from '../issues.js'
import {
  minUnitsInTargetBand,
  templatePriceRange,
  type ContractTemplate,
} from '../schemas/contracts.js'
import type { ResourceDefinition } from '../schemas/resources.js'
import { FILE, freighterBuildings, IdSet, resourceIds, type ReferenceRule } from './shared.js'

/** The tag that a resource needs to be requested by a contract (ADR-0011, section 3). */
export const CONTRACT_RESOURCE_TAG = 'advanced_component'

/**
 * Every template of `contracts.json` with its path, and the resource it names when that resource
 * exists. A rule that needs the resource skips a template without one: `contract-resources-exist`
 * reports it.
 */
function contractTemplates(config: GameConfig): {
  template: ContractTemplate
  path: PropertyKey[]
  resource: ResourceDefinition | undefined
}[] {
  const resourcesById = new Map(
    config.resources.resources.map((resource) => [resource.id, resource]),
  )
  return config.contracts.issuers.flatMap((issuer, issuerIndex) =>
    issuer.templates.map((template, templateIndex) => ({
      template,
      path: ['issuers', issuerIndex, 'templates', templateIndex],
      resource: resourcesById.get(template.resource_id),
    })),
  )
}

export const contractIssuersExist: ReferenceRule = {
  name: 'contract-issuers-exist',
  description: 'Every issuing hub of contracts.json names a hub of hubs.json.',
  check(config) {
    const hubs = new IdSet(
      'hub',
      FILE.hubs,
      config.hubs.hubs.map((hub) => hub.id),
    )
    return config.contracts.issuers.flatMap((issuer, index) =>
      hubs.check(issuer.hub_id, FILE.contracts, ['issuers', index, 'hub_id']),
    )
  },
}

export const contractResourcesExist: ReferenceRule = {
  name: 'contract-resources-exist',
  description: `Every template of contracts.json names a resource of resources.json that carries the tag ${CONTRACT_RESOURCE_TAG}.`,
  check(config) {
    const resources = resourceIds(config)
    return contractTemplates(config).flatMap(({ template, path, resource }): GameConfigIssue[] => {
      const issuePath = [...path, 'resource_id']
      if (resource === undefined) {
        return resources.check(template.resource_id, FILE.contracts, issuePath)
      }
      if (!resource.tags.includes(CONTRACT_RESOURCE_TAG)) {
        return [
          {
            file: FILE.contracts,
            path: issuePath,
            message: `"${resource.id}" has no tag ${CONTRACT_RESOURCE_TAG} in ${FILE.resources}, and contracts request advanced components only`,
          },
        ]
      }
      return []
    })
  },
}

export const contractSeedPricesInRange: ReferenceRule = {
  name: 'contract-seed-prices-in-range',
  description:
    'Every template of contracts.json has a price range that holds a whole number of credits, and its seed_price_credits lies in it: from ceil(reference * min_price_permille / 1000) to floor(reference * max_price_permille / 1000), where the reference is the base_value_credits of the resource.',
  check(config) {
    return contractTemplates(config).flatMap(({ template, path, resource }) => {
      if (resource === undefined) {
        return []
      }
      const range = templatePriceRange(resource.base_value_credits, config.contracts)
      const seed = template.seed_price_credits
      if (seed >= range.minCredits && seed <= range.maxCredits) {
        return []
      }
      if (range.minCredits > range.maxCredits) {
        return [
          {
            file: FILE.contracts,
            path: [...path, 'resource_id'],
            message: `the price range of "${resource.id}" holds no whole number of credits (reference value ${String(resource.base_value_credits)}, from ${String(range.minCredits)} to ${String(range.maxCredits)})`,
          },
        ]
      }
      return [
        {
          file: FILE.contracts,
          path: [...path, 'seed_price_credits'],
          message: `${String(seed)} is outside the price range of "${resource.id}", ${String(range.minCredits)} to ${String(range.maxCredits)} credits (reference value ${String(resource.base_value_credits)})`,
        },
      ]
    })
  },
}

export const contractBudgetsFillTargetBand: ReferenceRule = {
  name: 'contract-budgets-fill-target-band',
  description:
    'Every base_budget_credits of contracts.json, times min_daily_active_players, buys at least ceil(1000 / (1000 - target_fill_permille)) units at the highest price of its template, so that the smallest contract has a whole demand in the target band.',
  check(config) {
    const { min_daily_active_players: minPlayers, target_fill_permille } = config.contracts
    const units = minUnitsInTargetBand(target_fill_permille)
    return contractTemplates(config).flatMap(({ template, path, resource }) => {
      if (resource === undefined) {
        return []
      }
      const { maxCredits } = templatePriceRange(resource.base_value_credits, config.contracts)
      const smallestBudget = template.base_budget_credits * minPlayers
      const needed = units * maxCredits
      if (smallestBudget >= needed) {
        return []
      }
      return [
        {
          file: FILE.contracts,
          path: [...path, 'base_budget_credits'],
          message: `the smallest budget, ${String(smallestBudget)} credits (base_budget_credits times min_daily_active_players ${String(minPlayers)}), buys fewer than ${String(units)} units at the highest price of "${resource.id}", ${String(maxCredits)} credits: it needs at least ${String(needed)}`,
        },
      ]
    })
  },
}

export const contractGateIsTradeDockLevel: ReferenceRule = {
  name: 'contract-gate-is-trade-dock-level',
  description:
    'min_trade_dock_level of contracts.json is a level the Trade Dock (the building with operational_rules.freighter) can reach.',
  check(config) {
    const level = config.contracts.min_trade_dock_level
    return freighterBuildings(config)
      .filter(({ building }) => level > building.max_level)
      .map(({ building }) => ({
        file: FILE.contracts,
        path: ['min_trade_dock_level'],
        message: `${String(level)} is above the max_level ${String(building.max_level)} of the Trade Dock "${building.id}", so no station could deliver`,
      }))
  },
}
