import {
  askPrice,
  bidPrice,
  closestApproach,
  constructionCost,
  findBuiltStationBuilding,
  findStationBuilding,
  hubBuysCommodity,
  isConstructionQueueFull,
  maxLineUnits,
  playerBuyRoomUnits,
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
 * The scripted players of the economy harness (roadmap item `P7-06`). Each bot owns one station
 * and plays in sessions: it acts at the start and at the end of each session, and some bots at
 * instants of the contract week as well (`Bot.extraActs`). Before each act the world settles the
 * station to the instant, as a request of the API does. The bots play by simple rules that a
 * sensible player would follow; the harness measures the economy their play makes, not the best
 * play.
 */

/** What a bot does in the economy. */
export type BotRole = 'miner' | 'refiner' | 'hauler' | 'dumper' | 'contractor' | 'latecomer'

/**
 * When a delivering bot sends its goods to the cycler: as soon as it has a full freighter (or the
 * goods that fill what the contracts still take), or from the cycler's closest approach to its
 * station on.
 */
export type DeliveryTiming = 'full_freighter' | 'closest_approach'

/** A bot of a run: who it is, where its station stands and how developed it is when it joins. */
export interface BotProfile {
  readonly id: string
  readonly role: BotRole
  /** A short description of its size or place, for the report. */
  readonly label: string
  readonly position: Point
  /**
   * The levels of the buildings of its station when it joins, on top of the startup buildings of
   * `new-station.json`, or `null` for a new station. A developed station starts with the starting
   * kit and grant of a new one: everything else it has, it mines, makes or earns in the run.
   */
  readonly buildingLevels: Readonly<Record<string, number>> | null
  /** The index of the week in which it joins. */
  readonly joinsAtWeek: number
  /** Minutes after the hour at which its sessions start, so bots do not all act at once. */
  readonly sessionOffsetMinutes: number
  /** For a delivering bot: when it delivers. */
  readonly timing?: DeliveryTiming
  /** For a delivering bot: the contract resources it makes, in order. */
  readonly products?: readonly string[]
  /**
   * For the latecomer: the buildings to reach, in order, as `[building, level]`, before it
   * delivers.
   */
  readonly plan?: readonly (readonly [string, number])[]
}

/**
 * How the delivering bots fill the contracts: each on its own (`compete`), or as a group that holds
 * back (`hold_back`): it stops before a contract is full while the reward can still rise, and fills
 * it only after the target time once the reward is at the top of its range (`deliverableUnits`).
 */
export type DeliveryPolicy = 'compete' | 'hold_back'

/** One act of a bot. */
export interface BotTurn {
  readonly world: EconomyWorld
  readonly botId: string
  readonly at: number
  /** The contract week open at `at`. */
  readonly week: HarnessWeek
  readonly policy: DeliveryPolicy
  /** Whether this act is one of the bot's extra acts of the week, not a session act. */
  readonly extra: boolean
}

/** A bot: its profile and its rules of play. */
export interface Bot {
  readonly profile: BotProfile
  /** Plays one act. The station is settled to `turn.at`. */
  act(turn: BotTurn): void
  /** The instants of a week, outside its sessions, at which the bot acts too. */
  extraActs(week: HarnessWeek, world: EconomyWorld, policy: DeliveryPolicy): number[]
}

/** Water every bot keeps for its reactor and life support, beyond what it needs for recipes. */
const WATER_RESERVE = 300
/**
 * How far ahead a delivering bot plans its production: the longest gap between two of its
 * sessions, from the last session of a day to the first of the next.
 */
const PRODUCTION_HORIZON_MS = 11 * 3_600_000
/** Units of each component a refiner aims to hold ahead of what it sells. */
const COMPONENT_BATCH = 200
/** Units of a resource a bot keeps when it sells a surplus. */
const SURPLUS_KEEP = 200
/** The least margin, as a share of the ask, for which the hauler buys. */
const HAUL_MIN_MARGIN = 0.05
/** The share of the hauler's wallet it spends on one purchase, for room against price moves. */
const HAUL_WALLET_SHARE = 0.8
/** The smallest haul worth a freighter. */
const HAUL_MIN_UNITS = 50
/** Milliseconds after the target time at which a group that holds back fills a contract. */
const HOLD_BACK_DELAY_MS = 60_000

/**
 * Builds the bot of a profile.
 *
 * @param profile The profile.
 * @returns The bot.
 */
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

/**
 * The miner: mines the asteroid in range whose load is worth the most and sells every raw
 * resource, but its water reserve, where it pays the most.
 */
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
 * Sends the rigs of a bot that mines to sell: to the asteroid with the most water while it lacks
 * its reserve, and otherwise to the one whose load the hubs pay the most for now (`asteroidForSale`).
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

/** Sends the rigs of a bot that mines for a demand, while it may mine (`mayMine`). */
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

/**
 * The refiner: keeps its refinery on the component that lacks the most value, mines for the raw
 * resources that lacks, and sells every component where it pays the most.
 */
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

/**
 * The hauler: buys a commodity at the hub where it is cheapest and sells it on a second trip at
 * the hub that pays the most for it, when the gap leaves a margin after the spread and the
 * commission. It also mines and sells its raw resources, which pay for its first hauls.
 */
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

/** A purchase worth hauling: where to buy, what and how much. */
interface Haul {
  readonly fromHubId: string
  readonly resourceId: string
  readonly quantity: number
  readonly marginCredits: number
}

/**
 * The haul with the largest margin now: for every commodity listed at two hubs, the ask at one
 * against the bid at the other less the commission, for as many units as the freighter, the line
 * cap, the buy cap, the stock, the room at the other hub and the wallet allow.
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
        const bought = boughtRecently(world, botId, from.id, resourceId, at)
        const quantity = Math.floor(
          Math.min(
            world.freighter().cargoUnits,
            maxLineUnits(buying, world.rules.guards),
            maxLineUnits(selling, world.rules.guards),
            playerBuyRoomUnits(buying, world.rules.guards, bought),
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

/** Units of a commodity the bot bought at a hub in the buy window ending at `at`. */
function boughtRecently(
  world: EconomyWorld,
  botId: string,
  hubId: string,
  resourceId: string,
  at: number,
): number {
  const from = at - world.rules.guards.buyWindowMs
  return world.markets
    .trades()
    .filter(
      (trade) =>
        trade.botId === botId &&
        trade.hubId === hubId &&
        trade.resourceId === resourceId &&
        trade.side === 'purchase' &&
        trade.at >= from,
    )
    .reduce((sum, trade) => sum + trade.quantity, 0)
}

/**
 * The dumper: mines the most frequent asteroid and sells everything it holds, but its water
 * reserve, at the nearest hub that buys each resource, full loads, without looking at the room the
 * hub has left. When a hub refuses a line with `hub_stock_limit`, it sends the other lines alone.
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

/** The most frequent asteroid template, the one a player meets most. */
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

/** The hub nearest to a point that buys a resource, or `null` for none. */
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

/**
 * A contractor: makes its contract resources, alternating between them, mines what they lack and
 * delivers them to the cycler as its timing says. It sells what it does not need when its storage
 * runs full.
 */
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
 * The latecomer: joins in a later week with a new station and reaches the buildings of its plan
 * one after the other, making and mining what each next level costs. Until its Trade Dock reaches
 * the gate of contracts it tries one delivery a session, which is refused with `contract_locked`;
 * from then on it plays as a contractor.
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
 * What a delivering bot lacks: of each product, as many units beyond the product it holds least of
 * as its assembler makes in `PRODUCTION_HORIZON_MS` at full speed, shared between the products, so
 * it makes them in turn and mines and refines for a whole absence; and the water reserve.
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

/**
 * The units of a resource the station's maker of it turns out in `PRODUCTION_HORIZON_MS` at full
 * speed, at the maker's level; zero when the station cannot make it yet.
 */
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
 * Delivers the bot's products to the week's contracts as its timing and the policy allow: one
 * freighter after the other, each with the units the contracts may still take of every product,
 * within the freighter's cargo. With `full_freighter` it sends only full freighters or the units
 * that fill what may still be taken; with `closest_approach` it delivers nothing before the cycler's
 * closest approach to its station, at which it has an act of its own, and from then on everything
 * it may, as its freighters come home.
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
 * The units a contract may still take from a bot under a policy. Competing bots deliver up to the
 * demand. A group that holds back stops, while the reward is below the top of the template's price
 * range, at the share of the demand below which the next reward rises by the whole step bound
 * (`1000 / max_step_permille` of it: 80 percent with a step of 1.25), since a partial fill raises
 * the reward by the demand over the units delivered, up to that step. At the top of the range it
 * fills the contract, but only after the target time, so the reward stays there.
 */
export function deliverableUnits(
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

/** The instant of the week at which the cycler is nearest to the station. */
function closestApproachOf(week: HarnessWeek, station: StationState): number {
  return closestApproach(week.path, week, station.position)
}

/** The extra acts of a bot in a week. */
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

/** The resources the refinery makes. */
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

/** Everything the station holds, less the units to keep of some resources. */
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
 * Sells, when the station's storage is more than `STORAGE_HIGH_SHARE` full, what it holds beyond
 * `SURPLUS_KEEP` units of every resource it does not lack and does not deliver.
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
