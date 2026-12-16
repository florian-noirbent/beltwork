import {
  contractPriceRange,
  type ContractControllerParameters,
  type ContractPriceRange,
  type WorldBounds,
} from '@beltwork/domain'
import type { GameCatalog } from '@beltwork/game-config'
import { mapRules } from '../../map/config.js'

/** One template of `gameconfig/contracts.json`: an issuing hub and a resource it requests. */
export interface ContractTemplateRules {
  readonly hubId: string
  readonly resourceId: string
  /** `base_budget_credits`: what one contract can pay per daily active player. */
  readonly baseBudgetCredits: number
  /** The rewards the template may pay, from the resource's `base_value_credits`. */
  readonly priceRange: ContractPriceRange
  /** The seed and the controller values of the file. */
  readonly controller: ContractControllerParameters
}

/** The config that the creation of a contract week reads (ADR-0011, sections 2 to 5). */
export interface ContractWeekRules {
  /** `cycler.seed`. */
  readonly cyclerSeed: string
  /** `cycler.edge_margin_permille`. */
  readonly edgeMarginPermille: number
  /** `world_bounds` of `map.json`, which the cycler crosses. */
  readonly worldBounds: WorldBounds
  /** `min_daily_active_players`, the floor under the count. */
  readonly minDailyActivePlayers: number
  /** Every template of every issuing hub, in the order of the config. */
  readonly templates: readonly ContractTemplateRules[]
}

/**
 * Reads the contract rules from the catalog, which was validated at boot: every template names a
 * hub and a resource that exist, and its seed lies in its price range (`P6-14`).
 *
 * @param catalog The game catalog.
 * @returns The rules, in the domain's units.
 * @throws Error when a template names a resource the catalog lacks, which validation refuses.
 * @throws DomainError `invalid_contract_input` for a price range that holds no whole credit, which
 *   validation refuses too.
 */
export function contractWeekRulesFromCatalog(catalog: GameCatalog): ContractWeekRules {
  const config = catalog.config.contracts
  const templates = config.issuers.flatMap((issuer) =>
    issuer.templates.map((template): ContractTemplateRules => {
      const resource = catalog.resourcesById.get(template.resource_id)
      if (resource === undefined) {
        throw new Error(
          `contract template ${issuer.hub_id}/${template.resource_id} names no resource`,
        )
      }
      return {
        hubId: issuer.hub_id,
        resourceId: template.resource_id,
        baseBudgetCredits: template.base_budget_credits,
        priceRange: contractPriceRange(
          resource.base_value_credits,
          config.min_price_permille,
          config.max_price_permille,
        ),
        controller: {
          seedPriceCredits: template.seed_price_credits,
          targetFillPermille: config.target_fill_permille,
          maxStepPermille: config.max_step_permille,
        },
      }
    }),
  )
  return {
    cyclerSeed: config.cycler.seed,
    edgeMarginPermille: config.cycler.edge_margin_permille,
    worldBounds: mapRules(catalog).worldBounds,
    minDailyActivePlayers: config.min_daily_active_players,
    templates,
  }
}

/**
 * The issuing hubs of the rules, each once, in the order of the config.
 *
 * @param rules The contract rules.
 * @returns Hub ids.
 */
export function issuingHubIds(rules: ContractWeekRules): string[] {
  return [...new Set(rules.templates.map((template) => template.hubId))]
}
