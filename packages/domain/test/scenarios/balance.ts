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
 * The tools of the balance scenarios: pure functions of a game config that read no target, so other
 * runs can use them on the values they try.
 */

const WEEK_SEC = 7 * 24 * 3_600

/** Requested by contracts. */
const ADVANCED_TAG = 'advanced_component'

type Config = DeepReadonly<GameConfig>
type Blueprint = Config['blueprints']['blueprints'][number]
type Building = Config['buildings']['buildings'][number]

/** `base_value_credits` of `resources.json`. */
export function referenceValue(config: Config, resourceId: string): number {
  const resource = config.resources.resources.find((candidate) => candidate.id === resourceId)
  if (!resource) {
    throw new Error(`the config has no resource ${resourceId}`)
  }
  return resource.base_value_credits
}

function linesValue(config: Config, lines: Blueprint['inputs']): number {
  return lines.reduce(
    (total, line) => total + line.amount * referenceValue(config, line.resource_id),
    0,
  )
}

/** Outputs over inputs of one cycle, at reference values and a factory efficiency of 1. */
export function blueprintValueRatios(config: Config): Map<string, number> {
  return new Map(
    config.blueprints.blueprints.map((blueprint) => [
      blueprint.id,
      linesValue(config, blueprint.outputs) / linesValue(config, blueprint.inputs),
    ]),
  )
}

interface ContractTemplateValue {
  readonly hubId: string
  readonly resourceId: string
  /** In credits per unit (`contractPriceRange`). */
  readonly minCredits: number
  readonly maxCredits: number
  /** Of the first contract, per unit. */
  readonly seedCredits: number
  /** With the cheapest blueprint that makes the resource. */
  readonly inputCreditsPerUnit: number
  readonly seedDemandPerPlayer: number
  /** One factory at level 1 that never stops, with the fastest blueprint. */
  readonly levelOneWeeklyUnits: number
}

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

/** The mean `base_budget_credits`: the templates take turns, one contract a week. */
export function weeklyContractBudgetPerPlayer(config: Config): number {
  const budgets = config.contracts.issuers.flatMap((issuer) =>
    issuer.templates.map((template) => template.base_budget_credits),
  )
  return budgets.reduce((total, budget) => total + budget, 0) / budgets.length
}

/** One full load of the sensible asteroid (`sensibleRigLoad`). */
export function rigLoadValue(config: Config, rules: ScenarioRules, docksLevel: number): number {
  return [...sensibleRigLoad(config, rules, docksLevel)].reduce(
    (total, [resourceId, units]) => total + units * referenceValue(config, resourceId),
    0,
  )
}

/** Held by asteroids. */
const RAW_TAG = 'raw'

interface RawResourceBalance {
  readonly resourceId: string
  /** In an average haul: the compositions of the templates, by spawn weight. */
  readonly supplyShare: number
  /** Of the raw units that the contract resources take. */
  readonly demandShare: number
  /** Above 1 the belt holds more than the recipes ask for. */
  readonly supplyToDemand: number
}

/**
 * At a factory efficiency of 1. A resource is made by the first blueprint of `blueprints.json` that
 * outputs it, the main recipe of its chain; a raw resource is itself.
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
 * How the belt's mix of raw resources compares with the raw units of the first contract of every
 * template. A station ends up with too much of a resource far above 1, and has to look for one
 * below 1.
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

/** With the parameters the pricing rules read. */
interface HubCommodity {
  readonly hubId: string
  readonly resourceId: string
  readonly parameters: HubCommodityParameters
}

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

export function freighterCargoUnits(config: Config): number {
  const cargo = config.buildings.buildings.find((building) => building.operational_rules?.freighter)
    ?.operational_rules?.freighter?.cargo_units
  if (cargo === undefined) {
    throw new Error('the config has no building with a freighter')
  }
  return cargo
}

/**
 * From a stock at its target: the larger of the rise after buying a full cargo and the fall after
 * selling one, as a fraction of the price before. A freighter that would empty the stock counts as
 * `Infinity`.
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

/** At the commodity's target stock. */
export function seedAskPrice(commodity: HubCommodity): number {
  return askPrice(commodity.parameters, commodity.parameters.targetStock)
}

/** `null` when no level costs a component that contracts request. */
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

interface BuildingQueueHours {
  readonly buildingId: string
  /** From level 1 to `max_level`. */
  readonly levels: readonly number[]
  readonly total: number
}

/** Every level of every enabled building. */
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
 * At level 1, with one load of the sensible asteroid. The blueprints take the load in turn, in
 * config order, each for as many cycles as what is left pays for.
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

/** Every enabled building at its highest level, every rig away and both factories running. */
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
