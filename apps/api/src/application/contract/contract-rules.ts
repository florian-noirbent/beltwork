import {
  contractPriceRange,
  type ContractControllerParameters,
  type ContractPriceRange,
  type WorldBounds,
} from '@beltwork/domain'
import type { GameCatalog } from '@beltwork/game-config'
import { mapRules } from '../../map/config.js'

export interface ContractTemplateRules {
  readonly hubId: string
  readonly resourceId: string
  readonly baseBudgetCredits: number
  readonly priceRange: ContractPriceRange
  /** See ADR-0011, sections 2 to 5. */
  readonly controller: ContractControllerParameters
}

export interface ContractWeekRules {
  readonly cyclerSeed: string
  readonly edgeMarginPermille: number
  readonly worldBounds: WorldBounds
  readonly minDailyActivePlayers: number
  readonly templates: readonly ContractTemplateRules[]
}

/** The catalog was validated at boot, so every template names a hub and a resource that exist. */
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

/** Each once, in the order of the config. */
export function issuingHubIds(rules: ContractWeekRules): string[] {
  return [...new Set(rules.templates.map((template) => template.hubId))]
}
