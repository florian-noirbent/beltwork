import {
  resolveHubCommodityPricing,
  type DeepReadonly,
  type GameConfig,
} from '@beltwork/game-config'
import {
  contractPriceRange,
  marketGuardRulesFromConfig,
  tradeDockRulesFromCatalog,
  type BuildingConstruction,
  type ContractControllerParameters,
  type ContractPriceRange,
  type HubCommodityParameters,
  type MarketGuardRules,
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
 * The rules of the economy harness (roadmap item `P7-06`), read once from a game config: the station
 * rules of the scenarios, the Trade Dock, the market guards, the hubs with their pricing parameters,
 * the contract templates with their price ranges, and the nearest asteroid of every template. Every
 * value comes from the config; the harness adds no game number of its own.
 */

/** The game config the harness runs on. */
export type HarnessConfig = DeepReadonly<GameConfig>

/** One hub of `hubs.json`, with its commodities in the domain's units. */
export interface HarnessHub {
  readonly id: string
  readonly position: Point
  /** The pricing parameters of every commodity the hub lists, defaults applied, by resource id. */
  readonly commodities: ReadonlyMap<string, HubCommodityParameters>
}

/** One contract template of `contracts.json`, in the domain's units. */
export interface HarnessContractTemplate {
  /** The issuing hub, whose contract account pays the rewards. */
  readonly hubId: string
  readonly resourceId: string
  readonly baseBudgetCredits: number
  readonly priceRange: ContractPriceRange
  readonly controller: ContractControllerParameters
}

/** The contract rules of `contracts.json` that the harness reads. */
export interface HarnessContractRules {
  readonly templates: readonly HarnessContractTemplate[]
  readonly cyclerSeed: string
  readonly edgeMarginPermille: number
  readonly worldBounds: WorldBounds
  readonly minDailyActivePlayers: number
  /** `min_trade_dock_level`: the gate of contracts (D30). */
  readonly minTradeDockLevel: number
  /** `sink_faucet_target` in thousandths, or `null` when the config sets none. */
  readonly sinkFaucetTarget: { readonly minPermille: number; readonly maxPermille: number } | null
}

/** An asteroid template with the nearest asteroid of it that a station can expect. */
export interface HarnessAsteroid extends ScenarioAsteroid {
  /** The share of each raw resource in a load (`composition`), by resource id. */
  readonly composition: ReadonlyMap<string, number>
}

/** Everything the harness reads from the config. */
export interface HarnessRules {
  readonly config: HarnessConfig
  /** The rig dock, the station rules and the scanner rules of the scenarios. */
  readonly scenario: ScenarioRules
  readonly tradeDock: TradeDockRules
  readonly guards: MarketGuardRules
  /** The construction definition of every building type, by building id. */
  readonly buildings: ReadonlyMap<string, BuildingConstruction>
  readonly hubs: readonly HarnessHub[]
  readonly contracts: HarnessContractRules
  /** The reference value of every resource (`base_value_credits`), by resource id. */
  readonly referenceValues: ReadonlyMap<string, number>
  /** Every asteroid template, in config order. */
  readonly asteroids: readonly HarnessAsteroid[]
}

/**
 * Reads the harness rules from a config.
 *
 * @param config The game config.
 * @returns The rules.
 * @throws Error when the config lacks a rig dock or a Trade Dock, or a contract template names a
 *   resource that does not exist, which validation refuses.
 */
export function harnessRules(config: HarnessConfig): HarnessRules {
  const referenceValues = new Map(
    config.resources.resources.map((resource) => [resource.id, resource.base_value_credits]),
  )
  return {
    config,
    scenario: scenarioRules(config),
    tradeDock: tradeDockRulesFromCatalog({ config }),
    guards: marketGuardRulesFromConfig(config.hubs.market_guards),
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

/**
 * The template a contract resource belongs to.
 *
 * @param rules The harness rules.
 * @param resourceId A resource that a template requests.
 * @returns The template.
 * @throws Error when no template requests it.
 */
export function templateOf(rules: HarnessRules, resourceId: string): HarnessContractTemplate {
  const template = rules.contracts.templates.find(
    (candidate) => candidate.resourceId === resourceId,
  )
  if (template === undefined) {
    throw new Error(`no contract template requests ${resourceId}`)
  }
  return template
}

/**
 * A hub of the rules.
 *
 * @throws Error when the rules have no such hub.
 */
export function hubOf(rules: HarnessRules, hubId: string): HarnessHub {
  const hub = rules.hubs.find((candidate) => candidate.id === hubId)
  if (hub === undefined) {
    throw new Error(`the config has no hub ${hubId}`)
  }
  return hub
}
