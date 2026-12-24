import {
  resolveHubCommodityPricing,
  type DeepReadonly,
  type GameConfig,
} from '@beltwork/game-config'
import {
  contractPriceRange,
  tradeDockRulesFromCatalog,
  type BuildingConstruction,
  type ContractControllerParameters,
  type ContractPriceRange,
  type HubCommodityParameters,
  type Point,
  type TradeDockRules,
  type WorldBounds,
} from '../../src/index.js'
import {
  nearestAsteroidOf,
  scenarioRules,
  type ScenarioAsteroid,
  type ScenarioRules,
} from '../scenarios/first-hour.js'

/**
 * The rules of the economy harness, read once from a game config. The harness adds no game number
 * of its own.
 */

export type HarnessConfig = DeepReadonly<GameConfig>

/** In the domain's units. */
interface HarnessHub {
  readonly id: string
  readonly position: Point
  /** By resource id, defaults applied. */
  readonly commodities: ReadonlyMap<string, HubCommodityParameters>
}

export interface HarnessContractTemplate {
  /** Its contract account pays the rewards. */
  readonly hubId: string
  readonly resourceId: string
  readonly baseBudgetCredits: number
  readonly priceRange: ContractPriceRange
  readonly controller: ContractControllerParameters
}

interface HarnessContractRules {
  readonly templates: readonly HarnessContractTemplate[]
  readonly cyclerSeed: string
  readonly edgeMarginPermille: number
  readonly worldBounds: WorldBounds
  readonly minDailyActivePlayers: number
  readonly minTradeDockLevel: number
  /** In thousandths, or `null` when the config sets none. */
  readonly sinkFaucetTarget: { readonly minPermille: number; readonly maxPermille: number } | null
}

/** With the nearest asteroid of the template that a station can expect. */
export interface HarnessAsteroid extends ScenarioAsteroid {
  /** By resource id. */
  readonly composition: ReadonlyMap<string, number>
}

export interface HarnessRules {
  readonly config: HarnessConfig
  readonly scenario: ScenarioRules
  readonly tradeDock: TradeDockRules
  /** By building id. */
  readonly buildings: ReadonlyMap<string, BuildingConstruction>
  readonly hubs: readonly HarnessHub[]
  readonly contracts: HarnessContractRules
  /** `base_value_credits`, by resource id. */
  readonly referenceValues: ReadonlyMap<string, number>
  /** In config order. */
  readonly asteroids: readonly HarnessAsteroid[]
}

export function harnessRules(config: HarnessConfig): HarnessRules {
  const referenceValues = new Map(
    config.resources.resources.map((resource) => [resource.id, resource.base_value_credits]),
  )
  return {
    config,
    scenario: scenarioRules(config),
    tradeDock: tradeDockRulesFromCatalog({ config }),
    buildings: new Map(config.buildings.buildings.map((building) => [building.id, building])),
    hubs: config.hubs.hubs.map((hub) => ({
      id: hub.id,
      position: { x: hub.x, y: hub.y },
      commodities: new Map(
        hub.commodities.map((commodity) => {
          const pricing = resolveHubCommodityPricing(config.hubs.defaults, commodity)
          return [
            commodity.resource_id,
            {
              targetStock: pricing.target_stock,
              maxStock: pricing.max_stock,
              basePrice: pricing.base_price,
              elasticity: pricing.elasticity,
              spread: pricing.spread,
              hubBuys: pricing.hub_buys,
            },
          ]
        }),
      ),
    })),
    contracts: contractRules(config, referenceValues),
    referenceValues,
    asteroids: config.asteroids.asteroid_templates.map((template) => ({
      ...nearestAsteroidOf(config, template.id),
      composition: new Map(Object.entries(template.composition)),
    })),
  }
}

function contractRules(
  config: HarnessConfig,
  referenceValues: ReadonlyMap<string, number>,
): HarnessContractRules {
  const { contracts } = config
  const bounds = config.map.world_bounds
  return {
    templates: contracts.issuers.flatMap((issuer) =>
      issuer.templates.map((template) => {
        const reference = referenceValues.get(template.resource_id)
        if (reference === undefined) {
          throw new Error(`contract template ${template.resource_id} names no resource`)
        }
        return {
          hubId: issuer.hub_id,
          resourceId: template.resource_id,
          baseBudgetCredits: template.base_budget_credits,
          priceRange: contractPriceRange(
            reference,
            contracts.min_price_permille,
            contracts.max_price_permille,
          ),
          controller: {
            seedPriceCredits: template.seed_price_credits,
            targetFillPermille: contracts.target_fill_permille,
            maxStepPermille: contracts.max_step_permille,
          },
        }
      }),
    ),
    cyclerSeed: contracts.cycler.seed,
    edgeMarginPermille: contracts.cycler.edge_margin_permille,
    worldBounds: { minX: bounds.min_x, maxX: bounds.max_x, minY: bounds.min_y, maxY: bounds.max_y },
    minDailyActivePlayers: contracts.min_daily_active_players,
    minTradeDockLevel: contracts.min_trade_dock_level,
    sinkFaucetTarget: contracts.sink_faucet_target
      ? {
          minPermille: contracts.sink_faucet_target.min_permille,
          maxPermille: contracts.sink_faucet_target.max_permille,
        }
      : null,
  }
}

export function templateOf(rules: HarnessRules, resourceId: string): HarnessContractTemplate {
  const template = rules.contracts.templates.find(
    (candidate) => candidate.resourceId === resourceId,
  )
  if (template === undefined) {
    throw new Error(`no contract template requests ${resourceId}`)
  }
  return template
}

export function hubOf(rules: HarnessRules, hubId: string): HarnessHub {
  const hub = rules.hubs.find((candidate) => candidate.id === hubId)
  if (hub === undefined) {
    throw new Error(`the config has no hub ${hubId}`)
  }
  return hub
}
