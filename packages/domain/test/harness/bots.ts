import {
  askPrice,
  bidPrice,
  closestApproach,
  constructionCost,
  findBuiltStationBuilding,
  findStationBuilding,
  hubBuysCommodity,
  isConstructionQueueFull,
  saleCommissionRate,
  stationBuildingStatus,
  stationTradeDockLevel,
  targetFillMs,
  tradableQuantities,
  type Point,
  type StationState,
} from '../../src/index.js'
import type { HarnessContract, HarnessWeek } from './board.js'
import {
  asteroidForDemand,
  asteroidForSale,
  demandFor,
  launchFreeRigs,
  producerOf,
  mayMine,
  saleLines,
  sellToBestHubs,
  steerFactory,
  STORAGE_HIGH_SHARE,
  storageShare,
} from './play.js'
import type { HarnessRules } from './rules.js'
import { add, type EconomyWorld, type Units } from './world.js'

/**
 * The scripted players of the economy harness. Each bot owns one station and acts at the start and
 * at the end of each session, and some at instants of the contract week as well (`Bot.extraActs`).
 * They play by simple rules that a sensible player would follow, not the best play.
 */

type BotRole = 'miner' | 'refiner' | 'hauler' | 'dumper' | 'contractor' | 'latecomer'

/**
 * `full_freighter` sends as soon as it has a full freighter, or the goods that fill what the
 * contracts still take.
 */
type DeliveryTiming = 'full_freighter' | 'closest_approach'

export interface BotProfile {
  readonly id: string
  readonly role: BotRole
  /** Its size or place, for the report. */
  readonly label: string
  readonly position: Point
  /**
   * On top of the startup buildings, or `null` for a new station. A developed station still starts
   * with the starting kit and grant of a new one.
   */
  readonly buildingLevels: Readonly<Record<string, number>> | null
  /** Index of the week. */
  readonly joinsAtWeek: number
  /** So that bots do not all act at once. */
  readonly sessionOffsetMinutes: number
  readonly timing?: DeliveryTiming
  /** For a delivering bot, in order. */
  readonly products?: readonly string[]
  /** For the latecomer: the levels to reach before it delivers. */
  readonly plan?: readonly (readonly [string, number])[]
}

/**
 * `hold_back` stops before a contract is full while the reward can still rise (`deliverableUnits`).
 */
export type DeliveryPolicy = 'compete' | 'hold_back'

interface BotTurn {
  readonly world: EconomyWorld
  readonly botId: string
  readonly at: number
  /** Open at `at`. */
  readonly week: HarnessWeek
  readonly policy: DeliveryPolicy
  /** One of the bot's extra acts of the week, not a session act. */
  readonly extra: boolean
}

export interface Bot {
  readonly profile: BotProfile
  /** The station is settled to `turn.at`. */
  act(turn: BotTurn): void
  /** Outside its sessions. */
  extraActs(week: HarnessWeek, world: EconomyWorld, policy: DeliveryPolicy): number[]
}

/** For the reactor and life support, beyond what recipes need. */
const WATER_RESERVE = 300
/**
 * The longest gap between two sessions of a bot, from the last of a day to the first of the next.
 */
const PRODUCTION_HORIZON_MS = 11 * 3_600_000
/** Units of each component a refiner aims to hold ahead of what it sells. */
const COMPONENT_BATCH = 200
/** Units of a resource a bot keeps when it sells a surplus. */
const SURPLUS_KEEP = 200
/** As a share of the ask. */
const HAUL_MIN_MARGIN = 0.05
/** Per purchase, for room against price moves. */
const HAUL_WALLET_SHARE = 0.8
/** The smallest haul worth a freighter. */
const HAUL_MIN_UNITS = 50
/** After the target time, when a group that holds back fills a contract. */
const HOLD_BACK_DELAY_MS = 60_000

export function botOf(profile: BotProfile): Bot {
  const act = ACTS[profile.role]
  return {
    profile,
    act: (turn) => act(profile, turn),
    extraActs: (week, world, policy) => extraActsOf(profile, week, world, policy),
  }
}

const ACTS: Record<BotRole, (profile: BotProfile, turn: BotTurn) => void> = {
  miner: actMiner,
  refiner: actRefiner,
  hauler: actHauler,
  dumper: actDumper,
  contractor: actContractor,
  latecomer: actLatecomer,
}

function actMiner(_profile: BotProfile, { world, botId, at }: BotTurn): void {
  mineToSell(world, botId, at)
  sellToBestHubs(
    world,
    botId,
    at,
    offerAllBut(world.station(botId), new Map([['water', WATER_RESERVE]])),
  )
}

/**
 * To the asteroid with the most water while the bot lacks its reserve, otherwise to the one whose
 * load the hubs pay the most for.
 */
function mineToSell(world: EconomyWorld, botId: string, at: number): void {
  const station = world.station(botId)
  if (!mayMine(world.rules, station, WATER_RESERVE)) {
    return
  }
  const water = demandFor(world.rules, station, new Map([['water', WATER_RESERVE]]))
  const asteroid =
    asteroidForDemand(world.rules, station, water) ?? asteroidForSale(world, at, station)
  launchFreeRigs(world, botId, at, asteroid)
}

function mineForDemand(
  world: EconomyWorld,
  botId: string,
  at: number,
  demand: ReadonlyMap<string, number>,
): void {
  const station = world.station(botId)
  if (mayMine(world.rules, station, WATER_RESERVE)) {
    launchFreeRigs(world, botId, at, asteroidForDemand(world.rules, station, demand))
  }
}

function actRefiner(_profile: BotProfile, { world, botId, at }: BotTurn): void {
  const station = world.station(botId)
  const components = refineryOutputs(world.rules)
  const goal = new Map<string, number>([['water', WATER_RESERVE]])
  for (const resourceId of components) {
    goal.set(resourceId, (station.inventory.get(resourceId) ?? 0) + COMPONENT_BATCH)
  }
  const demand = demandFor(world.rules, station, goal)
  steerFactory(world, botId, at, 'refinery', demand)
  mineForDemand(world, botId, at, demand)
  const held = world.station(botId).inventory
  sellToBestHubs(
    world,
    botId,
    at,
    new Map(components.map((resourceId) => [resourceId, held.get(resourceId) ?? 0])),
  )
  sellSurplusWhenFull(world, botId, at, demand, new Set(components))
}

/** It also mines and sells its raw resources, which pay for its first hauls. */
function actHauler(_profile: BotProfile, { world, botId, at }: BotTurn): void {
  mineToSell(world, botId, at)
  sellToBestHubs(
    world,
    botId,
    at,
    offerAllBut(world.station(botId), new Map([['water', WATER_RESERVE]])),
  )
  if (world.freeFreighters(botId) > 0) {
    const haul = bestHaul(world, botId, at)
    if (haul !== null) {
      world.trade(botId, at, haul.fromHubId, [
        { resourceId: haul.resourceId, side: 'purchase', quantity: haul.quantity },
      ])
    }
  }
}

interface Haul {
  readonly fromHubId: string
  readonly resourceId: string
  readonly quantity: number
  readonly marginCredits: number
}

/**
 * The largest margin now, after the spread and the commission, for as many units as the freighter,
 * the stock, the room at the other hub and the wallet allow.
 */
function bestHaul(world: EconomyWorld, botId: string, at: number): Haul | null {
  const station = world.station(botId)
  const rate = saleCommissionRate(
    world.rules.tradeDock,
    stationTradeDockLevel(station, world.rules.tradeDock),
  )
  let best: Haul | null = null
  for (const from of world.rules.hubs) {
    for (const [resourceId, buying] of from.commodities) {
      for (const to of world.rules.hubs) {
        const selling = to.commodities.get(resourceId)
        if (to.id === from.id || selling === undefined || !hubBuysCommodity(selling)) {
          continue
        }
        const fromStock = world.markets.stock(from.id, resourceId, at)
        const toStock = world.markets.stock(to.id, resourceId, at)
        const ask = askPrice(buying, fromStock)
        const margin = bidPrice(selling, toStock) * (1 - rate) - ask
        if (margin < HAUL_MIN_MARGIN * ask) {
          continue
        }
        const quantity = Math.floor(
          Math.min(
            world.freighter().cargoUnits,
            tradableQuantities(buying, fromStock).maxPurchase,
            tradableQuantities(selling, toStock).maxSale,
            (station.walletCredits * HAUL_WALLET_SHARE) / ask,
          ),
        )
        if (quantity < HAUL_MIN_UNITS) {
          continue
        }
        const marginCredits = margin * quantity
        if (best === null || marginCredits > best.marginCredits) {
          best = { fromHubId: from.id, resourceId, quantity, marginCredits }
        }
      }
    }
  }
  return best
}

/**
 * It sells full loads at the nearest hub without looking at the room the hub has left. When a hub
 * refuses a line with `hub_stock_limit`, it sends the other lines alone.
 */
function actDumper(_profile: BotProfile, { world, botId, at }: BotTurn): void {
  if (mayMine(world.rules, world.station(botId), WATER_RESERVE)) {
    launchFreeRigs(world, botId, at, mostFrequent(world.rules))
  }
  const offer = offerAllBut(world.station(botId), new Map([['water', WATER_RESERVE]]))
  const refused = new Set<string>()
  for (let attempt = 0; attempt < 10 && world.freeFreighters(botId) > 0; attempt += 1) {
    const byHub = new Map<string, Units>()
    for (const [resourceId, units] of offer) {
      const hubId = nearestBuyer(world.rules, world.station(botId).position, resourceId)
      if (hubId !== null && !refused.has(`${hubId}/${resourceId}`) && units >= 1) {
        const group = byHub.get(hubId) ?? new Map<string, number>()
        group.set(resourceId, units)
        byHub.set(hubId, group)
      }
    }
    const next = [...byHub][0]
    if (next === undefined) {
      return
    }
    const [hubId, group] = next
    const lines = saleLines(world, at, hubId, group, false)
    const result = world.trade(botId, at, hubId, lines)
    if (result.ok) {
      for (const line of lines) {
        offer.set(line.resourceId, (offer.get(line.resourceId) ?? 0) - line.quantity)
      }
    } else if (result.code === 'hub_stock_limit') {
      const refusal = world.refusals.at(-1)
      for (const resourceId of refusal?.resourceIds ?? []) {
        refused.add(`${hubId}/${resourceId}`)
      }
    } else {
      return
    }
  }
}

/** The one a player meets most. */
function mostFrequent(rules: HarnessRules): HarnessRules['asteroids'][number] | null {
  const weights = new Map(
    rules.config.asteroids.asteroid_templates.map((template) => [
      template.id,
      template.spawn_weight,
    ]),
  )
  return (
    [...rules.asteroids].sort(
      (left, right) => (weights.get(right.templateId) ?? 0) - (weights.get(left.templateId) ?? 0),
    )[0] ?? null
  )
}

/** `null` when no hub buys the resource. */
function nearestBuyer(rules: HarnessRules, position: Point, resourceId: string): string | null {
  let best: string | null = null
  let bestDistance = Number.POSITIVE_INFINITY
  for (const hub of rules.hubs) {
    const parameters = hub.commodities.get(resourceId)
    if (parameters === undefined || !hubBuysCommodity(parameters)) {
      continue
    }
    const distance = Math.hypot(hub.position.x - position.x, hub.position.y - position.y)
    if (distance < bestDistance) {
      best = hub.id
      bestDistance = distance
    }
  }
  return best
}

function actContractor(profile: BotProfile, turn: BotTurn): void {
  const { world, botId, at } = turn
  const products = profile.products ?? []
  const demand = productDemand(world, botId, products)
  steerFactory(world, botId, at, 'assembler', demand)
  steerFactory(world, botId, at, 'refinery', demand)
  mineForDemand(world, botId, at, demand)
  deliver(profile, turn)
  sellSurplusWhenFull(world, botId, at, demand, new Set(products))
}

/**
 * It joins with a new station and builds its plan. Until its Trade Dock reaches the gate of
 * contracts it tries one delivery a session, which is refused with `contract_locked`; from then on
 * it plays as a contractor.
 */
function actLatecomer(profile: BotProfile, turn: BotTurn): void {
  const { world, botId, at } = turn
  const station = world.station(botId)
  const next = (profile.plan ?? []).find(
    ([buildingType, level]) => (findStationBuilding(station, buildingType)?.level ?? 0) < level,
  )
  if (next === undefined) {
    actContractor(profile, turn)
    return
  }
  const [product] = profile.products ?? []
  if (!turn.extra && product !== undefined) {
    world.deliver(botId, at, [{ resourceId: product, quantity: 1 }])
  }
  const [buildingType] = next
  const definition = world.rules.buildings.get(buildingType)
  if (definition === undefined) {
    throw new Error(`unknown building ${buildingType}`)
  }
  const existing = findStationBuilding(station, buildingType)
  const cost = constructionCost(definition, (existing?.level ?? 0) + 1)
  const queueFull = isConstructionQueueFull(station.buildings.map(stationBuildingStatus))
  if (!queueFull) {
    world.construct(botId, at, buildingType)
  }
  const goal = new Map<string, number>(Object.entries(cost))
  add(goal, 'water', WATER_RESERVE)
  const demand = demandFor(world.rules, world.station(botId), goal)
  steerFactory(world, botId, at, 'assembler', demand)
  steerFactory(world, botId, at, 'refinery', demand)
  mineForDemand(world, botId, at, demand)
  sellSurplusWhenFull(world, botId, at, demand, new Set(profile.products ?? []))
}

/**
 * Enough of each product for `PRODUCTION_HORIZON_MS` at full speed, shared between the products so
 * that it makes them in turn, and the water reserve.
 */
function productDemand(world: EconomyWorld, botId: string, products: readonly string[]): Units {
  const station = world.station(botId)
  const least = Math.min(...products.map((resourceId) => station.inventory.get(resourceId) ?? 0))
  const goal = new Map<string, number>()
  for (const resourceId of products) {
    goal.set(
      resourceId,
      least + Math.max(1, Math.floor(horizonUnits(world, station, resourceId) / products.length)),
    )
  }
  add(goal, 'water', WATER_RESERVE)
  return demandFor(world.rules, station, goal)
}

/** Zero when the station cannot make the resource yet. */
function horizonUnits(world: EconomyWorld, station: StationState, resourceId: string): number {
  const blueprint = producerOf(world.rules, station, resourceId)
  const level = blueprint
    ? (findBuiltStationBuilding(station, blueprint.buildingType)?.level ?? 0)
    : 0
  const output = blueprint?.outputs.find((line) => line.resourceKey === resourceId)
  if (blueprint === null || output === undefined || level === 0) {
    return 0
  }
  return (
    Math.floor(PRODUCTION_HORIZON_MS / world.fullSpeedCycleMs(blueprint.id, level)) * output.amount
  )
}

/**
 * With `full_freighter` it sends only full freighters or the units that fill what may still be
 * taken. With `closest_approach` it delivers nothing before the cycler's closest approach, and from
 * then on everything it may.
 */
function deliver(profile: BotProfile, turn: BotTurn): void {
  const { world, botId, at, week, policy } = turn
  if (profile.timing === 'closest_approach' && at < closestApproachOf(week, world.station(botId))) {
    return
  }
  const cargoUnits = world.freighter().cargoUnits
  for (let trip = 0; trip < 10 && world.freeFreighters(botId) > 0; trip += 1) {
    const station = world.station(botId)
    let room = cargoUnits
    let open = 0
    const lines: { resourceId: string; quantity: number }[] = []
    for (const resourceId of profile.products ?? []) {
      const contract = week.contracts.find(
        (candidate) => candidate.template.resourceId === resourceId,
      )
      if (contract === undefined) {
        continue
      }
      const takes = deliverableUnits(contract, week, at, policy)
      open += takes
      const quantity = Math.min(station.inventory.get(resourceId) ?? 0, takes, room)
      if (quantity > 0) {
        lines.push({ resourceId, quantity })
        room -= quantity
      }
    }
    const units = cargoUnits - room
    const full = units === cargoUnits || units === open
    if (lines.length === 0 || (profile.timing === 'full_freighter' && !full)) {
      return
    }
    if (!world.deliver(botId, at, lines).ok) {
      return
    }
  }
}

/**
 * Competing bots deliver up to the demand.
 *
 * A group that holds back stops, below the top of the price range, at the share of the demand that
 * still raises the next reward by the whole step bound (`1000 / max_step_permille`). At the top of
 * the range it fills the contract, but only after the target time, so the reward stays there.
 */
function deliverableUnits(
  contract: HarnessContract,
  week: HarnessWeek,
  at: number,
  policy: DeliveryPolicy,
): number {
  const { demandUnits, rewardPerUnit } = contract.terms
  const open = demandUnits - contract.committedUnits
  if (policy === 'compete') {
    return open
  }
  const { controller, priceRange } = contract.template
  if (rewardPerUnit < priceRange.maxCredits) {
    const holdAt = Math.floor((demandUnits * 1000) / controller.maxStepPermille)
    return Math.max(0, holdAt - contract.committedUnits)
  }
  const afterTarget = at >= week.opensAt + targetFillMs(controller)
  return afterTarget ? open : Math.max(0, open - 1)
}

/** When the cycler is nearest to the station. */
function closestApproachOf(week: HarnessWeek, station: StationState): number {
  return closestApproach(week.path, week, station.position)
}

function extraActsOf(
  profile: BotProfile,
  week: HarnessWeek,
  world: EconomyWorld,
  policy: DeliveryPolicy,
): number[] {
  if (profile.role !== 'contractor' && profile.role !== 'latecomer') {
    return []
  }
  const acts: number[] = []
  if (profile.timing === 'closest_approach') {
    acts.push(closestApproach(week.path, week, profile.position))
  }
  if (policy === 'hold_back') {
    const [template] = world.rules.contracts.templates
    if (template !== undefined) {
      acts.push(week.opensAt + targetFillMs(template.controller) + HOLD_BACK_DELAY_MS)
    }
  }
  return acts
}

function refineryOutputs(rules: HarnessRules): string[] {
  const outputs = new Set<string>()
  for (const blueprint of rules.scenario.station.blueprints.values()) {
    if (blueprint.buildingType === 'refinery') {
      for (const line of blueprint.outputs) {
        outputs.add(line.resourceKey)
      }
    }
  }
  return [...outputs]
}

/** Everything the station holds, less the units to keep. */
function offerAllBut(station: StationState, keep: ReadonlyMap<string, number>): Units {
  const offer = new Map<string, number>()
  for (const [resourceId, held] of station.inventory) {
    const units = held - (keep.get(resourceId) ?? 0)
    if (units >= 1) {
      offer.set(resourceId, units)
    }
  }
  return offer
}

/**
 * When storage is more than `STORAGE_HIGH_SHARE` full: what it holds beyond `SURPLUS_KEEP` and
 * neither lacks nor delivers.
 */
function sellSurplusWhenFull(
  world: EconomyWorld,
  botId: string,
  at: number,
  demand: ReadonlyMap<string, number>,
  keep: ReadonlySet<string>,
): void {
  const station = world.station(botId)
  if (storageShare(world.rules, station) < STORAGE_HIGH_SHARE) {
    return
  }
  const offer = new Map<string, number>()
  for (const [resourceId, held] of station.inventory) {
    if (!keep.has(resourceId) && (demand.get(resourceId) ?? 0) === 0 && held > SURPLUS_KEEP) {
      offer.set(resourceId, held - SURPLUS_KEEP)
    }
  }
  sellToBestHubs(world, botId, at, offer)
}
