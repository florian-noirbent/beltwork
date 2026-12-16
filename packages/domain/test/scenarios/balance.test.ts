import type { GameConfig } from '@beltwork/game-config'
import { loadGameCatalog } from '@beltwork/game-config/loader'
import { describe, expect, it } from 'vitest'
import { marketGuardRulesFromConfig, maxLineUnits, playerBuyCapUnits } from '../../src/index.js'
import {
  blueprintValueRatios,
  busiestStation,
  constructionQueueHours,
  contractTemplateValues,
  efficiencyWithLevel,
  factoryHoursPerRigLoad,
  firstTradeDockLevelWithAdvancedCost,
  freighterCargoUnits,
  freighterPriceMove,
  hubCommodities,
  rawResourceBalance,
  referenceValue,
  rigLoadValue,
  seedAskPrice,
  weeklyContractBudgetPerPlayer,
} from './balance.js'
import { blueprintsAtLevel, HOUR_MS } from './constraints.js'
import { scenarioRules } from './first-hour.js'

/**
 * The balance scenarios of roadmap item `P7-12` on the repository's config (`gameconfig/`): the
 * values of the balancing pass hold the pacing targets of the economy and of the progression that
 * `gameconfig/README.md` records ("Pacing targets of the economy and the progression"). Each
 * target is a constant of this file, not a config value, since nothing in the game reads it. Each
 * also has a test that a config which misses it fails, most of them with the values of before the
 * pass, so that the check is known to bite. The review of the pass (`P7-13`) changed the rig kit
 * recipe and added the target of the raw resources (`RAW_SUPPLY_TO_DEMAND`). The final balance
 * pass (`P8-08`) moved the seed demands with the contract budgets and added the two targets of the
 * market guards; its target that needs a run of the economy harness is in
 * `test/harness/tuning.test.ts`. A config change that breaks a target is fixed in the same pull
 * request (roadmap section 3.2).
 */

/**
 * The outputs of one cycle of any blueprint are worth this many times its inputs, at reference
 * values: refining and assembling always add value, and no recipe multiplies it.
 */
const RECIPE_VALUE_RATIO = { min: 1.3, max: 2.2 }
/**
 * The share of every raw resource in an average haul is between this many times its share in the
 * raw units the contract resources take: none piles up unused, and the scarcest is still found.
 * Added by the review of the pass (`P7-13`).
 */
const RAW_SUPPLY_TO_DEMAND = { min: 0.4, max: 1.5 }
/** A full freighter moves the spot price of any commodity at its target stock by at most a fifth. */
const MAX_PRICE_MOVE_PER_FREIGHTER = 0.2
/** Every base price of a hub lies within this many times the reference value of its resource. */
const HUB_BASE_PRICE_RATIO = { min: 0.8, max: 1.4 }
/**
 * The rig loads one rig brings home in a week of casual play: three sessions a day, two launches
 * a session.
 */
const WEEKLY_LOADS_PER_RIG = 3 * 2 * 7
/**
 * The contracts of one week can pay, per daily active player, between one and three times the
 * reference value of what one rig mines in that week.
 */
const WEEKLY_BUDGET_IN_RIG_WEEKS = { min: 1, max: 3 }
/**
 * The first contract of a template asks, per daily active player, for this share of what one
 * factory at level 1 makes of the resource in a week without a pause.
 */
const SEED_DEMAND_SHARE_OF_FACTORY_WEEK = { min: 0.1, max: 1 / 3 }
/**
 * The units a first contract asks for per daily active player, by resource: the template's budget
 * at its seed. The final balance pass (`P8-08`) moved them from 500 each to the shares that the
 * bots of the economy harness deliver (`test/harness/tuning.test.ts`).
 */
const SEED_DEMAND_PER_PLAYER: Readonly<Record<string, number>> = {
  station_parts: 555,
  rig_kits: 430,
}
/**
 * One player needs at least this many days to buy as many units of a hub commodity as its seed
 * stock holds, whatever the number of trips (`market_guards` of `hubs.json`, frozen by `P8-08`).
 */
const MIN_DAYS_TO_BUY_A_SEED_STOCK = 2
/** One rig load keeps a refinery at level 1 working for this many hours. */
const REFINERY_HOURS_PER_RIG_LOAD = { min: 1.5, max: 3 }
/** The first levels are built within a session: up to this level, in at most this many minutes. */
const IN_SESSION_LEVEL = 3
const IN_SESSION_MINUTES = 15
/** No level takes longer than a night. */
const LONGEST_LEVEL_HOURS = 12
/** Building every level of every building keeps the construction queue busy for this many hours. */
const TOTAL_QUEUE_HOURS = { min: 80, max: 160 }
/**
 * At the end of the progression the reactor and the radiators are needed near their own highest
 * level: the busiest station is slowed with either of them this many levels below it.
 */
const SUPPORT_LEVELS_BELOW_MAX = 2

const catalog = await loadGameCatalog()
const config = catalog.config as GameConfig
const rules = scenarioRules(config)

/** A deep, mutable copy of the repository's config (plain JSON), for runs that change a value. */
function configCopy(): GameConfig {
  return JSON.parse(JSON.stringify(catalog.config)) as GameConfig
}

/** The building of a config, which a test changes. */
function buildingOf(changed: GameConfig, buildingId: string) {
  const building = changed.buildings.buildings.find((candidate) => candidate.id === buildingId)
  if (!building) {
    throw new Error(`the config has no ${buildingId}`)
  }
  return building
}

/** A copy of the repository's config with other reference values. */
function withReferenceValues(values: Readonly<Record<string, number>>): GameConfig {
  const changed = configCopy()
  for (const resource of changed.resources.resources) {
    resource.base_value_credits = values[resource.id] ?? resource.base_value_credits
  }
  return changed
}

/** A copy of the repository's config with one growth per level of one building stat. */
function withStatGrowth(buildingId: string, stat: string, perLevelMultiplier: number): GameConfig {
  const changed = configCopy()
  const scaling = buildingOf(changed, buildingId).level_scaling.find(
    (candidate) => candidate.stat === stat,
  )
  if (!scaling || !('per_level_multiplier' in scaling)) {
    throw new Error(`${buildingId} does not multiply ${stat} per level`)
  }
  scaling.per_level_multiplier = perLevelMultiplier
  return changed
}

/** The inputs of Rig Kit Assembly before the review of the pass (`P7-13`). */
const RIG_KIT_INPUTS_BEFORE_REVIEW = { metal_plates: 8, wire_spools: 6, polymer_parts: 4 }

/** Sets the input amounts of Rig Kit Assembly in a config, which it changes. */
function withRigKitInputs(changed: GameConfig, amounts: Readonly<Record<string, number>>): void {
  const blueprint = changed.blueprints.blueprints.find(
    (candidate) => candidate.id === 'assemble_rig_kits',
  )
  if (!blueprint) {
    throw new Error('the config has no assemble_rig_kits')
  }
  for (const input of blueprint.inputs) {
    input.amount = amounts[input.resource_id] ?? input.amount
  }
}

/** Every pair of a refinery blueprint and an assembler blueprint that the highest levels run. */
function topFactoryPairs(changed: GameConfig): [string, string][] {
  const station = scenarioRules(changed).station
  const top = (buildingId: string) => buildingOf(changed, buildingId).max_level
  return blueprintsAtLevel(station, 'refinery', top('refinery')).flatMap((refinery) =>
    blueprintsAtLevel(station, 'assembler', top('assembler')).map((assembler): [string, string] => [
      refinery,
      assembler,
    ]),
  )
}

/**
 * The lowest station factor, in thousandths, that the busiest station gets over every pair of
 * blueprints while one building is a number of levels below its highest.
 */
function slowestFactor(changed: GameConfig, buildingId: string, levelsBelowMax: number): number {
  const changedRules = scenarioRules(changed)
  const level = buildingOf(changed, buildingId).max_level - levelsBelowMax
  return Math.min(
    ...topFactoryPairs(changed).map(
      ([refinery, assembler]) =>
        efficiencyWithLevel(
          busiestStation(changed, changedRules, { refinery, assembler }),
          changedRules,
          buildingId,
          level,
        ).stationPermille,
    ),
  )
}

describe('balance scenarios: the value chain', () => {
  it('adds value with every blueprint, between 1.3 and 2.2 times the inputs', () => {
    const ratios = blueprintValueRatios(config)

    expect(ratios.size).toBe(config.blueprints.blueprints.length)
    for (const [blueprintId, ratio] of ratios) {
      expect(ratio, blueprintId).toBeGreaterThanOrEqual(RECIPE_VALUE_RATIO.min)
      expect(ratio, blueprintId).toBeLessThanOrEqual(RECIPE_VALUE_RATIO.max)
    }
  })

  it('misses the target with the reference values of before the balancing pass: assembling lost value', () => {
    // Rig kits at 2,400 and station parts at 3,000 credits were worth about half their inputs.
    const ratios = blueprintValueRatios(
      withReferenceValues({ rig_kits: 2_400, station_parts: 3_000 }),
    )

    expect(ratios.get('assemble_rig_kits')).toBeLessThan(1)
    expect(ratios.get('assemble_station_parts')).toBeLessThan(1)
  })

  it('pays less than the inputs at the lowest contract reward and more at the seed', () => {
    const templates = contractTemplateValues(config)

    expect(templates.length).toBeGreaterThan(0)
    for (const template of templates) {
      // At the floor a delivery is no sure profit, so a contract that pays too little is left
      // alone and its reward rises (ADR-0011, section 5).
      expect(template.minCredits, template.resourceId).toBeLessThan(template.inputCreditsPerUnit)
      expect(template.seedCredits, template.resourceId).toBeGreaterThan(
        template.inputCreditsPerUnit,
      )
      expect(template.seedCredits, template.resourceId).toBe(
        referenceValue(config, template.resourceId),
      )
    }
  })
  it('misses that target with the reference values of before the balancing pass: the seed paid less than the inputs', () => {
    // Rig kits at 2,400 credits took components worth 4,800, and station parts at 3,000 took 5,900.
    const changed = withReferenceValues({
      conductors: 300,
      carbon_materials: 200,
      metal_plates: 500,
      wire_spools: 600,
      polymer_parts: 500,
      coolant_cells: 800,
      rig_kits: 2_400,
      station_parts: 3_000,
    })
    withRigKitInputs(changed, RIG_KIT_INPUTS_BEFORE_REVIEW)
    for (const template of changed.contracts.issuers.flatMap((issuer) => issuer.templates)) {
      template.seed_price_credits = referenceValue(changed, template.resource_id)
    }

    const templates = contractTemplateValues(changed)

    expect(templates.map((template) => template.inputCreditsPerUnit)).toEqual([5_900, 4_800])
    for (const template of templates) {
      expect(template.seedCredits, template.resourceId).toBeLessThan(template.inputCreditsPerUnit)
    }
  })
})

describe('balance scenarios: the raw resources', () => {
  it('holds every raw resource in the belt at 0.4 to 1.5 times its share in the contract recipes', () => {
    const balance = rawResourceBalance(config)

    expect(balance.map((entry) => entry.resourceId)).toEqual([
      'water',
      'metals',
      'conductors',
      'carbon_materials',
    ])
    for (const entry of balance) {
      expect(entry.supplyToDemand, entry.resourceId).toBeGreaterThanOrEqual(
        RAW_SUPPLY_TO_DEMAND.min,
      )
      expect(entry.supplyToDemand, entry.resourceId).toBeLessThanOrEqual(RAW_SUPPLY_TO_DEMAND.max)
    }
    // Conductors stay the resource a station looks for, as the balancing pass intends.
    const scarcest = [...balance].sort((left, right) => left.supplyToDemand - right.supplyToDemand)
    expect(scarcest[0]?.resourceId).toBe('conductors')
  })

  it('misses the target with the rig kit recipe of before the review: the belt held three times the carbon', () => {
    // 8 plates, 6 wire spools and 4 polymer parts: carbon materials were 27 percent of a haul and
    // 9 percent of what the contract resources took.
    const changed = configCopy()
    withRigKitInputs(changed, RIG_KIT_INPUTS_BEFORE_REVIEW)

    const carbon = rawResourceBalance(changed).find(
      (entry) => entry.resourceId === 'carbon_materials',
    )

    expect(carbon?.supplyToDemand).toBeGreaterThan(RAW_SUPPLY_TO_DEMAND.max)
    expect(carbon?.supplyToDemand).toBeGreaterThan(3)
  })
})

describe('balance scenarios: the hubs', () => {
  it('moves no spot price by more than a fifth with one full freighter', () => {
    const cargo = freighterCargoUnits(config)

    for (const commodity of hubCommodities(config)) {
      expect(
        freighterPriceMove(commodity, cargo),
        `${commodity.hubId} ${commodity.resourceId}`,
      ).toBeLessThanOrEqual(MAX_PRICE_MOVE_PER_FREIGHTER)
    }
  })

  it('misses the target with the advanced stocks of before the balancing pass: one freighter emptied them', () => {
    const changed = configCopy()
    for (const hub of changed.hubs.hubs) {
      for (const commodity of hub.commodities) {
        if (commodity.resource_id === 'rig_kits' || commodity.resource_id === 'station_parts') {
          commodity.target_stock = 500
          commodity.max_stock = 1_500
        }
      }
    }

    const moves = hubCommodities(changed)
      .filter((commodity) => commodity.parameters.targetStock === 500)
      .map((commodity) => freighterPriceMove(commodity, freighterCargoUnits(changed)))

    expect(moves).toEqual([Infinity, Infinity, Infinity])
  })

  it('sets every base price between 0.8 and 1.4 times the reference value of its resource', () => {
    for (const commodity of hubCommodities(config)) {
      const ratio = commodity.parameters.basePrice / referenceValue(config, commodity.resourceId)
      const label = `${commodity.hubId} ${commodity.resourceId}`

      expect(ratio, label).toBeGreaterThanOrEqual(HUB_BASE_PRICE_RATIO.min)
      expect(ratio, label).toBeLessThanOrEqual(HUB_BASE_PRICE_RATIO.max)
    }
  })

  it('misses that target with the base prices of before the balancing pass for the advanced components', () => {
    // 2,700 and 3,400 credits at the Ares Freight Depot, 2,300 at the Tranquility Relay: about a
    // third of the reference values of the pass.
    const changed = configCopy()
    const before: Record<string, Record<string, number>> = {
      ares_depot: { rig_kits: 2_700, station_parts: 3_400 },
      tranquility_relay: { rig_kits: 2_300 },
    }
    for (const hub of changed.hubs.hubs) {
      for (const commodity of hub.commodities) {
        commodity.base_price = before[hub.id]?.[commodity.resource_id] ?? commodity.base_price
      }
    }

    const ratios = hubCommodities(changed)
      .filter((commodity) => before[commodity.hubId]?.[commodity.resourceId] !== undefined)
      .map(
        (commodity) =>
          commodity.parameters.basePrice / referenceValue(changed, commodity.resourceId),
      )

    expect(ratios).toHaveLength(3)
    for (const ratio of ratios) {
      expect(ratio).toBeLessThan(HUB_BASE_PRICE_RATIO.min)
    }
  })

  it('sells no contract resource below the seed reward of its contract at the seed stock', () => {
    const seeds = new Map(
      contractTemplateValues(config).map((template) => [template.resourceId, template.seedCredits]),
    )
    const listed = hubCommodities(config).filter((commodity) => seeds.has(commodity.resourceId))

    expect(listed.length).toBeGreaterThan(0)
    for (const commodity of listed) {
      // A hub is no source of deliveries while the reward is at its seed or below.
      expect(seedAskPrice(commodity), `${commodity.hubId} ${commodity.resourceId}`).toBeGreaterThan(
        seeds.get(commodity.resourceId) ?? Infinity,
      )
    }
  })

  it('misses that target when the Tranquility Relay asks 100 credits less for rig kits', () => {
    const changed = configCopy()
    const rigKits = changed.hubs.hubs
      .find((hub) => hub.id === 'tranquility_relay')
      ?.commodities.find((commodity) => commodity.resource_id === 'rig_kits')
    if (!rigKits) {
      throw new Error('the Tranquility Relay lists no rig kits')
    }
    rigKits.base_price -= 100

    const [relay] = hubCommodities(changed).filter(
      (commodity) => commodity.hubId === 'tranquility_relay' && commodity.resourceId === 'rig_kits',
    )

    expect(relay && seedAskPrice(relay)).toBeLessThan(referenceValue(changed, 'rig_kits'))
  })
})

describe('balance scenarios: the market guards', () => {
  /** The guards of a config with the given ratios in place of its own. */
  function guardsWith(ratios: { maxTradeRatio?: number; maxPlayerBuyRatio?: number }) {
    return { ...marketGuardRulesFromConfig(config.hubs.market_guards), ...ratios }
  }

  /** The days one player needs to buy the seed stock of a commodity under the guards. */
  function daysToBuySeedStock(
    commodity: ReturnType<typeof hubCommodities>[number],
    guards: ReturnType<typeof guardsWith>,
  ): number {
    const windowsPerDay = (24 * HOUR_MS) / guards.buyWindowMs
    return (
      commodity.parameters.targetStock /
      (playerBuyCapUnits(commodity.parameters, guards) * windowsPerDay)
    )
  }

  it('let a full freighter trade one line of any commodity', () => {
    // The smallest markets seed 3,000 units, a fifth of which is 600, above the cargo of 500.
    const guards = guardsWith({})
    const cargo = freighterCargoUnits(config)

    for (const commodity of hubCommodities(config)) {
      expect(
        maxLineUnits(commodity.parameters, guards),
        `${commodity.hubId} ${commodity.resourceId}`,
      ).toBeGreaterThanOrEqual(cargo)
    }
  })

  it('miss that target with a trade size cap of a tenth, which refuses a freighter of rig kits', () => {
    const guards = guardsWith({ maxTradeRatio: 0.1 })
    const refused = hubCommodities(config).filter(
      (commodity) => maxLineUnits(commodity.parameters, guards) < freighterCargoUnits(config),
    )

    expect(refused.map((commodity) => commodity.resourceId)).toContain('rig_kits')
  })

  it('keep one player from buying a seed stock in less than two days', () => {
    const guards = guardsWith({})

    for (const commodity of hubCommodities(config)) {
      expect(
        daysToBuySeedStock(commodity, guards),
        `${commodity.hubId} ${commodity.resourceId}`,
      ).toBeGreaterThanOrEqual(MIN_DAYS_TO_BUY_A_SEED_STOCK)
    }
  })

  it('miss that target with a purchase cap of the whole seed stock a day', () => {
    const guards = guardsWith({ maxPlayerBuyRatio: 1 })

    for (const commodity of hubCommodities(config)) {
      expect(daysToBuySeedStock(commodity, guards)).toBeLessThan(MIN_DAYS_TO_BUY_A_SEED_STOCK)
    }
  })
})

describe('balance scenarios: the contracts', () => {
  /** The weekly budget per daily active player, in weeks of one rig's haul at reference value. */
  function budgetInRigWeeks(changed: GameConfig): number {
    return (
      weeklyContractBudgetPerPlayer(changed) /
      (WEEKLY_LOADS_PER_RIG * rigLoadValue(changed, scenarioRules(changed)))
    )
  }

  it('can pay per daily active player between one and three weeks of one rig at reference value', () => {
    // 8,100,000 credits against 42 loads of 109,500 credits.
    expect(rigLoadValue(config, rules)).toBe(109_500)
    expect(budgetInRigWeeks(config)).toBeGreaterThanOrEqual(WEEKLY_BUDGET_IN_RIG_WEEKS.min)
    expect(budgetInRigWeeks(config)).toBeLessThanOrEqual(WEEKLY_BUDGET_IN_RIG_WEEKS.max)
  })

  it('asks per daily active player for a tenth to a third of the week of a factory at level 1', () => {
    // 5,000,000 and 3,100,000 credits at the seeds of 9,000 and 7,200 (`P8-08`).
    for (const template of contractTemplateValues(config)) {
      const share = template.seedDemandPerPlayer / template.levelOneWeeklyUnits

      expect(template.seedDemandPerPlayer, template.resourceId).toBe(
        SEED_DEMAND_PER_PLAYER[template.resourceId],
      )
      expect(share, template.resourceId).toBeGreaterThanOrEqual(
        SEED_DEMAND_SHARE_OF_FACTORY_WEEK.min,
      )
      expect(share, template.resourceId).toBeLessThanOrEqual(SEED_DEMAND_SHARE_OF_FACTORY_WEEK.max)
    }
  })

  it('misses both targets with the budgets of before the balancing pass', () => {
    // 29,500,000 and 28,300,000 credits, the whole week of an assembler at level 5 for each.
    const changed = configCopy()
    const budgets: Record<string, number> = { station_parts: 29_500_000, rig_kits: 28_300_000 }
    for (const template of changed.contracts.issuers.flatMap((issuer) => issuer.templates)) {
      template.base_budget_credits = budgets[template.resource_id] ?? template.base_budget_credits
    }

    expect(budgetInRigWeeks(changed)).toBeGreaterThan(WEEKLY_BUDGET_IN_RIG_WEEKS.max)
    for (const template of contractTemplateValues(changed)) {
      expect(
        template.seedDemandPerPlayer / template.levelOneWeeklyUnits,
        template.resourceId,
      ).toBeGreaterThan(SEED_DEMAND_SHARE_OF_FACTORY_WEEK.max)
    }
  })

  it('opens deliveries at the first Trade Dock level that costs an advanced component (D30)', () => {
    const firstLevel = firstTradeDockLevelWithAdvancedCost(config)

    expect(firstLevel).not.toBeNull()
    expect(config.contracts.min_trade_dock_level).toBeGreaterThanOrEqual(firstLevel ?? Infinity)
  })

  it('misses that target with the gate of before the balancing pass, level 3', () => {
    const changed = configCopy()
    changed.contracts.min_trade_dock_level = 3

    expect(changed.contracts.min_trade_dock_level).toBeLessThan(
      firstTradeDockLevelWithAdvancedCost(changed) ?? 0,
    )
  })
})

describe('balance scenarios: production', () => {
  it('keeps a refinery at level 1 working for one and a half to three hours with one rig load', () => {
    const hours = factoryHoursPerRigLoad(config, rules)

    // 33 cycles of plates, 3 of wire and 15 of polymer parts from 330 metals, 30 conductors and
    // 150 carbon materials: 6 150 seconds.
    expect(hours).toBeCloseTo(6_150 / 3_600, 9)
    expect(hours).toBeGreaterThanOrEqual(REFINERY_HOURS_PER_RIG_LOAD.min)
    expect(hours).toBeLessThanOrEqual(REFINERY_HOURS_PER_RIG_LOAD.max)
  })

  it('misses the target with the cycle times of before the balancing pass, half as long', () => {
    const changed = configCopy()
    for (const blueprint of changed.blueprints.blueprints) {
      blueprint.base_duration_sec /= 2
    }

    expect(factoryHoursPerRigLoad(changed, scenarioRules(changed))).toBeLessThan(
      REFINERY_HOURS_PER_RIG_LOAD.min,
    )
  })
})

describe('balance scenarios: construction time', () => {
  /** A copy of the repository's config with one time multiplier per level for every building. */
  function withTimeMultiplier(multiplier: number): GameConfig {
    const changed = configCopy()
    for (const building of changed.buildings.buildings) {
      building.upgrade_curve.time_multiplier_per_level = multiplier
    }
    return changed
  }

  /** The sum of the queue hours of every building. */
  function totalHours(changed: GameConfig): number {
    return constructionQueueHours(changed).reduce((total, building) => total + building.total, 0)
  }

  it('builds the first three levels of every building within a session', () => {
    for (const building of constructionQueueHours(config)) {
      for (const hours of building.levels.slice(0, IN_SESSION_LEVEL)) {
        expect(hours * 60, building.buildingId).toBeLessThanOrEqual(IN_SESSION_MINUTES)
      }
    }
  })

  it('takes at most a night for the longest level', () => {
    for (const building of constructionQueueHours(config)) {
      expect(Math.max(...building.levels), building.buildingId).toBeLessThanOrEqual(
        LONGEST_LEVEL_HOURS,
      )
    }
  })

  it('keeps the construction queue busy for 80 to 160 hours over the whole station', () => {
    expect(totalHours(config)).toBeGreaterThanOrEqual(TOTAL_QUEUE_HOURS.min)
    expect(totalHours(config)).toBeLessThanOrEqual(TOTAL_QUEUE_HOURS.max)
  })

  it('misses the session with a time multiplier of 2.2: level 3 of the assembler takes 21 minutes', () => {
    const assembler = constructionQueueHours(withTimeMultiplier(2.2)).find(
      (entry) => entry.buildingId === 'assembler',
    )

    expect((assembler?.levels[IN_SESSION_LEVEL - 1] ?? 0) * 60).toBeGreaterThan(IN_SESSION_MINUTES)
  })

  it('misses the total with a time multiplier of 1.45, as before the balancing pass, and the night with 1.8', () => {
    expect(totalHours(withTimeMultiplier(1.45))).toBeLessThan(TOTAL_QUEUE_HOURS.min)
    expect(
      Math.max(...constructionQueueHours(withTimeMultiplier(1.8)).flatMap((entry) => entry.levels)),
    ).toBeGreaterThan(LONGEST_LEVEL_HOURS)
  })
})

describe('balance scenarios: power and heat at the end of the progression', () => {
  it.each(['fusion_reactor', 'radiators'])(
    'runs the busiest station at full speed with the %s at their highest level',
    (buildingId) => {
      expect(slowestFactor(config, buildingId, 0)).toBe(1000)
    },
  )

  it.each(['fusion_reactor', 'radiators'])(
    'slows the busiest station with the %s two levels below their highest',
    (buildingId) => {
      const factor = slowestFactor(config, buildingId, SUPPORT_LEVELS_BELOW_MAX)

      expect(factor).toBeLessThan(1000)
      expect(factor).toBeGreaterThan(rules.station.efficiencyFloorPermille)
    },
  )

  it('misses the target with the growth of before the balancing pass: half the levels of the reactor carried everything', () => {
    // 1.28 per level: the reactor at level 5 of 10 generated more than the busiest station draws.
    const changed = withStatGrowth('fusion_reactor', 'power_generation_kw', 1.28)

    expect(slowestFactor(changed, 'fusion_reactor', 5)).toBe(1000)
  })

  it('misses the target with radiators that grow by 1.18 per level, as before the balancing pass', () => {
    const changed = withStatGrowth('radiators', 'heat_dissipation_hps', 1.18)

    expect(slowestFactor(changed, 'radiators', SUPPORT_LEVELS_BELOW_MAX)).toBe(1000)
  })
})
