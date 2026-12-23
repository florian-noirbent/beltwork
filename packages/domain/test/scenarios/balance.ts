import type { DeepReadonly, GameConfig } from '@beltwork/game-config'
import {
  askPrice,
  constructionCost,
  constructionDurationMs,
  contractPriceRange,
  spotPrice,
  stationEfficiency,
  toQuantity,
  type HubCommodityParameters,
  type StationEfficiency,
  type StationState,
} from '../../src/index.js'
import {
  firstSessionStation,
  HOUR_MS,
  sensibleRigLoad,
  withBuildingLevels,
  withRunningJobs,
} from './constraints.js'
import { freshAsteroid, launchRig, sensibleAsteroid, type ScenarioRules } from './first-hour.js'

/**
 * The tools of the balance scenarios of roadmap item `P7-12` (`balance.test.ts`): pure functions
 * of a game config that compute the figures the balancing pass paces the economy and the
 * progression by. Like the tools of the constraint scenarios (`constraints.ts`), they read no
 * target, so the review of the pass (`P7-13`) and the economy harness (`P7-06`) can run them on
 * the values they try. The review added `rawResourceBalance`.
 */

const WEEK_SEC = 7 * 24 * 3_600

/** The tag of the resources that contracts request (`resources.json`). */
const ADVANCED_TAG = 'advanced_component'

type Config = DeepReadonly<GameConfig>
type Blueprint = Config['blueprints']['blueprints'][number]
type Building = Config['buildings']['buildings'][number]

/**
 * The reference value of a resource (`base_value_credits` of `resources.json`).
 *
 * @param config The game config.
 * @param resourceId The resource.
 * @returns Whole credits per unit.
 * @throws Error when the config has no such resource.
 */
export function referenceValue(config: Config, resourceId: string): number {
  const resource = config.resources.resources.find((candidate) => candidate.id === resourceId)
  if (!resource) {
    throw new Error(`the config has no resource ${resourceId}`)
  }
  return resource.base_value_credits
}

/** The reference value of the lines of a blueprint, inputs or outputs. */
function linesValue(config: Config, lines: Blueprint['inputs']): number {
  return lines.reduce(
    (total, line) => total + line.amount * referenceValue(config, line.resource_id),
    0,
  )
}

/**
 * How much value each blueprint adds: the reference value of the outputs of one cycle divided by
 * that of its inputs, at a factory efficiency of 1.
 *
 * @param config The game config.
 * @returns The ratio of every blueprint, by blueprint id.
 */
export function blueprintValueRatios(config: Config): Map<string, number> {
  return new Map(
    config.blueprints.blueprints.map((blueprint) => [
      blueprint.id,
      linesValue(config, blueprint.outputs) / linesValue(config, blueprint.inputs),
    ]),
  )
}

/** One contract template next to what its resource costs to assemble. */
export interface ContractTemplateValue {
  readonly hubId: string
  readonly resourceId: string
  /** The lowest and the highest reward per unit, in credits (`contractPriceRange`). */
  readonly minCredits: number
  readonly maxCredits: number
  /** The reward per unit of the first contract. */
  readonly seedCredits: number
  /**
   * The reference value of the inputs that one unit takes, with the cheapest blueprint that makes
   * the resource.
   */
  readonly inputCreditsPerUnit: number
  /** The units the first contract asks for per daily active player. */
  readonly seedDemandPerPlayer: number
  /**
   * The units one factory at level 1 makes in a week when it never stops, with the fastest
   * blueprint that makes the resource.
   */
  readonly levelOneWeeklyUnits: number
}

/**
 * Every contract template of `contracts.json` with the figures that size it.
 *
 * @param config The game config.
 * @returns One entry per template, in config order.
 * @throws Error when no blueprint makes a template's resource.
 */
export function contractTemplateValues(config: Config): ContractTemplateValue[] {
  const { contracts } = config
  return contracts.issuers.flatMap((issuer) =>
    issuer.templates.map((template): ContractTemplateValue => {
      const makers = config.blueprints.blueprints.flatMap((blueprint) => {
        const output = blueprint.outputs.find((line) => line.resource_id === template.resource_id)
        return output ? [{ blueprint, amount: output.amount }] : []
      })
      if (makers.length === 0) {
        throw new Error(`no blueprint makes ${template.resource_id}`)
      }
      const range = contractPriceRange(
        referenceValue(config, template.resource_id),
        contracts.min_price_permille,
        contracts.max_price_permille,
      )
      return {
        hubId: issuer.hub_id,
        resourceId: template.resource_id,
        minCredits: range.minCredits,
        maxCredits: range.maxCredits,
        seedCredits: template.seed_price_credits,
        inputCreditsPerUnit: Math.min(
          ...makers.map(({ blueprint, amount }) => linesValue(config, blueprint.inputs) / amount),
        ),
        seedDemandPerPlayer: Math.floor(template.base_budget_credits / template.seed_price_credits),
        levelOneWeeklyUnits: Math.max(
          ...makers.map(
            ({ blueprint, amount }) => (WEEK_SEC / blueprint.base_duration_sec) * amount,
          ),
        ),
      }
    }),
  )
}

/**
 * The credits that the contracts of one week can pay per daily active player: the sum of every
 * `base_budget_credits`.
 *
 * @param config The game config.
 * @returns Whole credits.
 */
export function weeklyContractBudgetPerPlayer(config: Config): number {
  return config.contracts.issuers
    .flatMap((issuer) => issuer.templates)
    .reduce((total, template) => total + template.base_budget_credits, 0)
}

/**
 * The reference value of one full rig load of the sensible asteroid (`sensibleRigLoad`).
 *
 * @param config The game config.
 * @param rules The scenario's rules.
 * @param docksLevel The level of the mining docks, which sets the load.
 * @returns Credits.
 */
export function rigLoadValue(config: Config, rules: ScenarioRules, docksLevel: number): number {
  return [...sensibleRigLoad(config, rules, docksLevel)].reduce(
    (total, [resourceId, units]) => total + units * referenceValue(config, resourceId),
    0,
  )
}

/** The tag of the resources that asteroids hold (`resources.json`). */
const RAW_TAG = 'raw'

/** One raw resource in the belt against what the contract resources take of it. */
export interface RawResourceBalance {
  readonly resourceId: string
  /** The share of an average haul: the compositions of the templates, by spawn weight. */
  readonly supplyShare: number
  /** The share of the raw units that the contract resources take (`rawResourceBalance`). */
  readonly demandShare: number
  /** `supplyShare / demandShare`: above 1 the belt holds more than the recipes ask for. */
  readonly supplyToDemand: number
}

/**
 * The raw units that one unit of a resource takes, at a factory efficiency of 1. A raw resource
 * is itself. Any other resource is made by the first blueprint of `blueprints.json` that outputs
 * it, the main recipe of its chain, and takes the raw units of that blueprint's inputs divided
 * by the amount it outputs.
 *
 * @throws Error when a resource is not raw and no blueprint makes it.
 */
function rawUnitsPerUnit(config: Config, resourceId: string): Map<string, number> {
  const resource = config.resources.resources.find((candidate) => candidate.id === resourceId)
  if (resource?.tags.includes(RAW_TAG)) {
    return new Map([[resourceId, 1]])
  }
  for (const blueprint of config.blueprints.blueprints) {
    const output = blueprint.outputs.find((line) => line.resource_id === resourceId)
    if (!output) {
      continue
    }
    const raw = new Map<string, number>()
    for (const input of blueprint.inputs) {
      for (const [rawId, units] of rawUnitsPerUnit(config, input.resource_id)) {
        raw.set(rawId, (raw.get(rawId) ?? 0) + (units * input.amount) / output.amount)
      }
    }
    return raw
  }
  throw new Error(`no blueprint makes ${resourceId}`)
}

/**
 * How the belt's mix of raw resources compares with the mix the contract resources take. The
 * supply is the average haul (the composition of every asteroid template, weighted by its
 * `spawn_weight`). The demand is the raw units of the first contract of every template
 * (`seedDemandPerPlayer` units of its resource), each made by the main recipe of its chain. A
 * resource far above 1 is one that a station ends up with and cannot use, and a resource below 1
 * is one it has to look for.
 *
 * @param config The game config.
 * @returns One entry per raw resource, in the order of `resources.json`.
 * @throws Error when the contracts take none of a raw resource, or no blueprint makes a
 *   contract resource.
 */
export function rawResourceBalance(config: Config): RawResourceBalance[] {
  const templates = config.asteroids.asteroid_templates
  const totalWeight = templates.reduce((total, template) => total + template.spawn_weight, 0)
  const demand = new Map<string, number>()
  for (const template of contractTemplateValues(config)) {
    for (const [rawId, units] of rawUnitsPerUnit(config, template.resourceId)) {
      demand.set(rawId, (demand.get(rawId) ?? 0) + units * template.seedDemandPerPlayer)
    }
  }
  const totalDemand = [...demand.values()].reduce((total, units) => total + units, 0)
  return config.resources.resources
    .filter((resource) => resource.tags.includes(RAW_TAG))
    .map((resource): RawResourceBalance => {
      const units = demand.get(resource.id)
      if (units === undefined) {
        throw new Error(`the contract resources take no ${resource.id}`)
      }
      const supplyShare = templates.reduce(
        (total, template) =>
          total + ((template.composition[resource.id] ?? 0) * template.spawn_weight) / totalWeight,
        0,
      )
      const demandShare = units / totalDemand
      return {
        resourceId: resource.id,
        supplyShare,
        demandShare,
        supplyToDemand: supplyShare / demandShare,
      }
    })
}

/** A commodity of a hub with the parameters the pricing rules read. */
export interface HubCommodity {
  readonly hubId: string
  readonly resourceId: string
  readonly parameters: HubCommodityParameters
}

/**
 * Every commodity of every hub of `hubs.json`, with the defaults applied.
 *
 * @param config The game config.
 * @returns The commodities, in config order.
 */
export function hubCommodities(config: Config): HubCommodity[] {
  const { defaults, hubs } = config.hubs
  return hubs.flatMap((hub) =>
    hub.commodities.map((commodity) => ({
      hubId: hub.id,
      resourceId: commodity.resource_id,
      parameters: {
        targetStock: commodity.target_stock,
        maxStock: commodity.max_stock,
        basePrice: commodity.base_price,
        elasticity: commodity.elasticity ?? defaults.elasticity,
        spread: commodity.spread ?? defaults.spread,
        ...(commodity.hub_buys === undefined ? {} : { hubBuys: commodity.hub_buys }),
      },
    })),
  )
}

/**
 * The cargo of the Trade Dock freighter, in units.
 *
 * @param config The game config.
 * @returns `operational_rules.freighter.cargo_units` of the building that has a freighter.
 * @throws Error when no building has one.
 */
export function freighterCargoUnits(config: Config): number {
  const cargo = config.buildings.buildings.find((building) => building.operational_rules?.freighter)
    ?.operational_rules?.freighter?.cargo_units
  if (cargo === undefined) {
    throw new Error('the config has no building with a freighter')
  }
  return cargo
}

/**
 * How far one full freighter moves the spot price of a commodity whose stock is at its target:
 * the larger of the rise after the freighter bought its cargo and the fall after it sold it, as a
 * fraction of the price before. A freighter that would empty the stock counts as a rise of
 * `Infinity`.
 *
 * @param commodity The commodity.
 * @param cargoUnits The freighter's cargo.
 * @returns A fraction of the base price, zero or more.
 */
export function freighterPriceMove(commodity: HubCommodity, cargoUnits: number): number {
  const { parameters } = commodity
  if (cargoUnits >= parameters.targetStock) {
    return Infinity
  }
  const base = spotPrice(parameters, parameters.targetStock)
  const afterPurchase = spotPrice(parameters, parameters.targetStock - cargoUnits)
  const afterSale = spotPrice(parameters, parameters.targetStock + cargoUnits)
  return Math.max(afterPurchase / base - 1, 1 - afterSale / base)
}

/**
 * The ask price of a commodity at its target stock: what a unit costs a player at the hub's seed.
 *
 * @param commodity The commodity.
 * @returns Credits per unit.
 */
export function seedAskPrice(commodity: HubCommodity): number {
  return askPrice(commodity.parameters, commodity.parameters.targetStock)
}

/**
 * The lowest level of the Trade Dock that costs an advanced component, the resources that
 * contracts request.
 *
 * @param config The game config.
 * @returns The level, or `null` when no level of the Trade Dock costs one.
 * @throws Error when no building has a freighter.
 */
export function firstTradeDockLevelWithAdvancedCost(config: Config): number | null {
  const dock = config.buildings.buildings.find((building) => building.operational_rules?.freighter)
  if (!dock) {
    throw new Error('the config has no building with a freighter')
  }
  const advanced = new Set(
    config.resources.resources
      .filter((resource) => resource.tags.includes(ADVANCED_TAG))
      .map((resource) => resource.id),
  )
  for (let level = 1; level <= dock.max_level; level += 1) {
    if (Object.keys(constructionCost(dock, level)).some((resourceId) => advanced.has(resourceId))) {
      return level
    }
  }
  return null
}

/** The construction times of one building, in hours. */
export interface BuildingQueueHours {
  readonly buildingId: string
  /** The time of each level, from level 1 to `max_level`. */
  readonly levels: readonly number[]
  /** The sum of the levels. */
  readonly total: number
}

/**
 * The time every level of every enabled building takes in the construction queue.
 *
 * @param config The game config.
 * @returns One entry per building, in config order.
 */
export function constructionQueueHours(config: Config): BuildingQueueHours[] {
  return config.buildings.buildings
    .filter((building) => building.enabled)
    .map((building: Building) => {
      const levels = Array.from(
        { length: building.max_level },
        (_, index) => constructionDurationMs(building, index + 1) / HOUR_MS,
      )
      return {
        buildingId: building.id,
        levels,
        total: levels.reduce((total, hours) => total + hours, 0),
      }
    })
}

/**
 * How long one rig load of the sensible asteroid keeps a refinery at level 1 working: the
 * blueprints the refinery runs at level 1 take the load in turn, in config order, each for as many
 * cycles as what is left of the load pays for.
 *
 * @param config The game config.
 * @param rules The scenario's rules.
 * @param docksLevel The level of the mining docks, which sets the load.
 * @param refineryId The factory building, `refinery` by default.
 * @returns Hours of cycles at full speed.
 */
export function factoryHoursPerRigLoad(
  config: Config,
  rules: ScenarioRules,
  docksLevel: number,
  refineryId = 'refinery',
): number {
  const left = new Map<string, number>(sensibleRigLoad(config, rules, docksLevel))
  let seconds = 0
  for (const blueprint of config.blueprints.blueprints) {
    if (blueprint.building_id !== refineryId || blueprint.unlock_prereqs.building_level_min > 1) {
      continue
    }
    const cycles = Math.min(
      ...blueprint.inputs.map((input) =>
        Math.floor((left.get(input.resource_id) ?? 0) / input.amount),
      ),
    )
    for (const input of blueprint.inputs) {
      left.set(input.resource_id, (left.get(input.resource_id) ?? 0) - cycles * input.amount)
    }
    seconds += cycles * blueprint.base_duration_sec
  }
  return seconds / 3_600
}

/**
 * A station with every enabled building at its highest level, every rig away and both factories
 * running: the station a player has at the end of the progression, at its busiest.
 *
 * @param config The game config.
 * @param rules The scenario's rules.
 * @param jobs The blueprint each factory runs, by building type.
 * @returns The station, its cycles started at the station efficiency of that instant.
 * @throws Error when a launch or a job is refused for another reason than a full dock.
 */
export function busiestStation(
  config: Config,
  rules: ScenarioRules,
  jobs: Readonly<Record<string, string>>,
): StationState {
  const levels = Object.fromEntries(
    config.buildings.buildings
      .filter((building) => building.enabled)
      .map((building) => [building.id, building.max_level]),
  )
  const built = withBuildingLevels(firstSessionStation(config, rules), levels)
  // Ample water, so that neither the reactor nor life support is dry.
  let station: StationState = {
    ...built,
    inventory: new Map([...built.inventory, ['water', toQuantity(1_000)]]),
  }
  for (let index = 1; ; index += 1) {
    const asteroid = freshAsteroid(sensibleAsteroid(config), index)
    const launch = launchRig(
      rules,
      station,
      asteroid,
      station.lastSimulatedAt,
      `balance-rig-${String(index)}`,
    )
    if (!launch.ok) {
      if (launch.refusal.code !== 'no_available_mining_rig') {
        throw new Error(`the station refuses the launch: ${launch.refusal.code}`)
      }
      break
    }
    station = {
      ...station,
      miningOperations: [...station.miningOperations, launch.transition.operation],
    }
  }
  return withRunningJobs(station, jobs, rules.station)
}

/**
 * The station efficiency of a station after one of its buildings is set to another level, with
 * everything else as it is.
 *
 * @param station The station.
 * @param rules The scenario's rules.
 * @param buildingType The building to change.
 * @param level Its level.
 * @returns The efficiency, as a cycle that starts then would get it.
 */
export function efficiencyWithLevel(
  station: StationState,
  rules: ScenarioRules,
  buildingType: string,
  level: number,
): StationEfficiency {
  return stationEfficiency(
    {
      ...station,
      buildings: station.buildings.map((building) =>
        building.buildingType === buildingType ? { ...building, level } : building,
      ),
    },
    rules.station,
  )
}
