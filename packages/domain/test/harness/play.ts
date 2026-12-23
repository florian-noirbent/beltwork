import {
  bidPrice,
  findBuiltStationBuilding,
  hubBuysCommodity,
  isMiningOperationActive,
  stationScanArea,
  storageCapacityCm3,
  storageUseCm3,
  tradableQuantities,
  type FactoryBlueprint,
  type StationState,
  type TradeLine,
} from '../../src/index.js'
import { rigCargoUnits } from '../scenarios/first-hour.js'
import type { HarnessAsteroid, HarnessRules } from './rules.js'
import { add, type EconomyWorld, type Units } from './world.js'

/**
 * The decisions the bots of the economy harness (roadmap item `P7-06`) share: what a station needs
 * to reach a goal, which blueprint a factory runs, which asteroid a rig mines, and which lines a
 * freighter sells. They read the station and the rules only and change nothing.
 */

/**
 * The blueprint that makes a resource and that the station can run now: the first of the config,
 * in its order, whose building the station has built at the blueprint's level or above.
 *
 * @returns The blueprint, or `null` for a raw resource or one the station cannot make yet.
 */
export function producerOf(
  rules: HarnessRules,
  station: StationState,
  resourceId: string,
): FactoryBlueprint | null {
  for (const blueprint of rules.scenario.station.blueprints.values()) {
    if (!blueprint.outputs.some((line) => line.resourceKey === resourceId)) {
      continue
    }
    const building = findBuiltStationBuilding(station, blueprint.buildingType)
    if (building !== undefined && building.level >= blueprint.minBuildingLevel) {
      return blueprint
    }
  }
  return null
}

/**
 * What a station lacks to hold a goal: the goal's units it does not hold, and through the
 * blueprints it can run, the inputs of the cycles that would make them, down to the raw resources.
 * The cargo its rigs bring home counts as held (`incomingCargo`). Every unit held is counted once,
 * against the first need that reaches it.
 *
 * @param rules The harness rules.
 * @param station The station.
 * @param goal The units to hold, by resource.
 * @returns The units lacking, by resource, every one above zero.
 */
export function demandFor(
  rules: HarnessRules,
  station: StationState,
  goal: ReadonlyMap<string, number>,
): Units {
  const available = new Map<string, number>(station.inventory)
  for (const [resourceId, units] of incomingCargo(rules, station)) {
    add(available, resourceId, units)
  }
  const demand = new Map<string, number>()
  const needs: [string, number][] = [...goal]
  for (let need = needs.shift(); need !== undefined; need = needs.shift()) {
    const [resourceId, units] = need
    const taken = Math.min(available.get(resourceId) ?? 0, units)
    available.set(resourceId, (available.get(resourceId) ?? 0) - taken)
    const rest = units - taken
    if (rest <= 0) {
      continue
    }
    add(demand, resourceId, rest)
    const blueprint = producerOf(rules, station, resourceId)
    const output = blueprint?.outputs.find((line) => line.resourceKey === resourceId)
    if (blueprint === null || output === undefined) {
      continue
    }
    const cycles = Math.ceil(rest / output.amount)
    for (const input of blueprint.inputs) {
      needs.push([input.resourceKey, cycles * input.amount])
    }
  }
  return demand
}

/** Whether the station holds the inputs of one cycle of a blueprint. */
export function canRunCycle(station: StationState, blueprint: FactoryBlueprint): boolean {
  return blueprint.inputs.every(
    (input) => (station.inventory.get(input.resourceKey) ?? 0) >= input.amount,
  )
}

/** How many cycles of a blueprint the station's inventory pays for. */
export function runnableCycles(station: StationState, blueprint: FactoryBlueprint): number {
  return Math.min(
    ...blueprint.inputs.map((input) =>
      Math.floor((station.inventory.get(input.resourceKey) ?? 0) / input.amount),
    ),
  )
}

/** The blueprints a built factory of the station can run at its level, in config order. */
export function blueprintsOf(
  rules: HarnessRules,
  station: StationState,
  buildingType: string,
): FactoryBlueprint[] {
  const building = findBuiltStationBuilding(station, buildingType)
  if (building === undefined) {
    return []
  }
  return [...rules.scenario.station.blueprints.values()].filter(
    (blueprint) =>
      blueprint.buildingType === buildingType && blueprint.minBuildingLevel <= building.level,
  )
}

/**
 * The blueprint a factory should run for a demand: among those it can run with the inputs of one
 * cycle held, the one whose outputs lack the most reference value.
 *
 * @returns The blueprint, or `null` when no runnable blueprint makes anything lacking.
 */
export function blueprintForDemand(
  rules: HarnessRules,
  station: StationState,
  buildingType: string,
  demand: ReadonlyMap<string, number>,
): FactoryBlueprint | null {
  let best: FactoryBlueprint | null = null
  let bestValue = 0
  for (const blueprint of blueprintsOf(rules, station, buildingType)) {
    if (!canRunCycle(station, blueprint)) {
      continue
    }
    const value = blueprint.outputs.reduce(
      (sum, line) =>
        sum +
        (demand.get(line.resourceKey) ?? 0) * (rules.referenceValues.get(line.resourceKey) ?? 0),
      0,
    )
    if (value > bestValue) {
      best = blueprint
      bestValue = value
    }
  }
  return best
}

/**
 * Gives a factory the blueprint a demand asks for. The job it has is kept while it runs and its
 * outputs are still lacking; otherwise the factory switches to `blueprintForDemand`, and keeps its
 * job when that finds none or the same blueprint (a blocked continuous job retries by itself at
 * every instant of the station).
 */
export function steerFactory(
  world: EconomyWorld,
  botId: string,
  at: number,
  buildingType: string,
  demand: ReadonlyMap<string, number>,
): void {
  const station = world.station(botId)
  const job = findBuiltStationBuilding(station, buildingType)?.job ?? null
  if (job !== null && job.status === 'running') {
    const current = world.rules.scenario.station.blueprints.get(job.blueprintId)
    if (current?.outputs.some((line) => (demand.get(line.resourceKey) ?? 0) > 0)) {
      return
    }
  }
  const blueprint = blueprintForDemand(world.rules, station, buildingType, demand)
  if (blueprint !== null && blueprint.id !== job?.blueprintId) {
    world.setJob(botId, at, buildingType, blueprint.id)
  }
}

/** The asteroid templates whose nearest asteroid lies within the station's scan range. */
export function reachableAsteroids(rules: HarnessRules, station: StationState): HarnessAsteroid[] {
  const area = stationScanArea(station, rules.scenario.scanner)
  if (area === null) {
    return []
  }
  return rules.asteroids.filter((asteroid) => asteroid.distance <= area.rangeUnits)
}

/** The units of each raw resource in one full rig load that a station brings from an asteroid. */
export function loadOf(
  rules: HarnessRules,
  station: StationState,
  asteroid: HarnessAsteroid,
): Units {
  const cargo = rigCargoUnits(station, rules.scenario.docks)
  return new Map(
    [...asteroid.composition].map(([resourceId, share]) => [resourceId, share * cargo]),
  )
}

/**
 * The cargo the station's rigs bring home: for every rig away, the units it holds on its asteroid
 * split by the template's composition. It is an estimate, as the cargo split rounds.
 */
export function incomingCargo(rules: HarnessRules, station: StationState): Units {
  const incoming = new Map<string, number>()
  for (const operation of station.miningOperations) {
    if (!isMiningOperationActive(operation)) {
      continue
    }
    const asteroid = rules.asteroids.find(
      (candidate) => candidate.templateId === operation.asteroidTemplateId,
    )
    for (const [resourceId, share] of asteroid?.composition ?? []) {
      add(incoming, resourceId, share * operation.quantityTarget)
    }
  }
  return incoming
}

/** The share of the station's storage capacity that its inventory takes, 1 without storage. */
export function storageShare(rules: HarnessRules, station: StationState): number {
  const storage = rules.scenario.station.storage
  const capacity = storageCapacityCm3(station.buildings, storage)
  return capacity === 0 ? 1 : storageUseCm3(station.inventory, storage) / capacity
}

/**
 * The asteroid a station mines for a demand: the reachable one whose load holds the most units
 * of what is lacking.
 *
 * @returns The asteroid, or `null` when none in range holds anything lacking.
 */
export function asteroidForDemand(
  rules: HarnessRules,
  station: StationState,
  demand: ReadonlyMap<string, number>,
): HarnessAsteroid | null {
  let best: HarnessAsteroid | null = null
  let bestUnits = 0
  for (const asteroid of reachableAsteroids(rules, station)) {
    let units = 0
    for (const [resourceId, inLoad] of loadOf(rules, station, asteroid)) {
      units += Math.min(inLoad, demand.get(resourceId) ?? 0)
    }
    if (units > bestUnits) {
      best = asteroid
      bestUnits = units
    }
  }
  return best
}

/**
 * The asteroid a station mines to sell: the reachable one whose load the hubs would pay the most
 * for now, each resource at the best bid of a hub that has room for a whole load of it.
 *
 * @returns The asteroid, or `null` when no hub has room for any load in range.
 */
export function asteroidForSale(
  world: EconomyWorld,
  at: number,
  station: StationState,
): HarnessAsteroid | null {
  let best: HarnessAsteroid | null = null
  let bestValue = 0
  for (const asteroid of reachableAsteroids(world.rules, station)) {
    let value = 0
    for (const [resourceId, units] of loadOf(world.rules, station, asteroid)) {
      value += units * bestBid(world, at, resourceId, units)
    }
    if (value > bestValue) {
      best = asteroid
      bestValue = value
    }
  }
  return best
}

/**
 * Whether a bot sends its rigs out: while its storage is below `STORAGE_HIGH_SHARE` of its
 * capacity, and above it only when it lacks water for its reactor and life support. A full storage
 * refuses launches (`storage_full`) until the station sells or uses goods, and a hub that is full
 * buys nothing, so a sensible player keeps room for water.
 */
export function mayMine(rules: HarnessRules, station: StationState, waterReserve: number): boolean {
  if (storageShare(rules, station) < STORAGE_HIGH_SHARE) {
    return true
  }
  const water =
    (station.inventory.get('water') ?? 0) + (incomingCargo(rules, station).get('water') ?? 0)
  return water < waterReserve
}

/** The share of its storage above which a bot stops mining and sells what it does not need. */
export const STORAGE_HIGH_SHARE = 0.7

/** Sends every free rig of the bot to an asteroid, until a launch is refused. */
export function launchFreeRigs(
  world: EconomyWorld,
  botId: string,
  at: number,
  asteroid: HarnessAsteroid | null,
): void {
  if (asteroid === null) {
    return
  }
  for (let free = world.freeRigs(botId); free > 0; free -= 1) {
    if (!world.launch(botId, at, asteroid).ok) {
      return
    }
  }
}

/**
 * The best bid for a resource now among the hubs that have room for `units` more of it, zero when
 * none has.
 */
export function bestBid(
  world: EconomyWorld,
  at: number,
  resourceId: string,
  units: number,
): number {
  let best = 0
  for (const hub of world.rules.hubs) {
    const parameters = hub.commodities.get(resourceId)
    if (parameters === undefined || !hubBuysCommodity(parameters)) {
      continue
    }
    const stock = world.markets.stock(hub.id, resourceId, at)
    if (tradableQuantities(parameters, stock).maxSale >= units) {
      best = Math.max(best, bidPrice(parameters, stock))
    }
  }
  return best
}

/**
 * The hub that pays the most for a unit of a resource now: the highest bid among the hubs that
 * buy it and have room for a unit.
 *
 * @returns The hub id, or `null` when no hub takes it.
 */
export function bestBidHub(world: EconomyWorld, at: number, resourceId: string): string | null {
  let best: string | null = null
  let bestBid = 0
  for (const hub of world.rules.hubs) {
    const parameters = hub.commodities.get(resourceId)
    if (parameters === undefined || !hubBuysCommodity(parameters)) {
      continue
    }
    const stock = world.markets.stock(hub.id, resourceId, at)
    if (tradableQuantities(parameters, stock).maxSale === 0) {
      continue
    }
    const bid = bidPrice(parameters, stock)
    if (bid > bestBid) {
      best = hub.id
      bestBid = bid
    }
  }
  return best
}

/**
 * The sale lines of one freighter to a hub: the offered units of every resource the hub buys, in
 * the order offered, each, when `withinRoom`, within the room the hub has left, all together within
 * the freighter's cargo.
 *
 * @param world The world.
 * @param at The instant.
 * @param hubId The hub.
 * @param offer The units the bot is ready to sell, by resource, in its order of preference.
 * @param withinRoom Whether to keep each line within the hub's room. A bot that does not is refused
 *   with `hub_stock_limit` once a commodity is full.
 * @returns The lines, possibly none.
 */
export function saleLines(
  world: EconomyWorld,
  at: number,
  hubId: string,
  offer: ReadonlyMap<string, number>,
  withinRoom: boolean,
): TradeLine[] {
  const hub = world.rules.hubs.find((candidate) => candidate.id === hubId)
  let cargo = world.freighter().cargoUnits
  const lines: TradeLine[] = []
  for (const [resourceId, offered] of offer) {
    const parameters = hub?.commodities.get(resourceId)
    if (parameters === undefined || !hubBuysCommodity(parameters) || cargo === 0) {
      continue
    }
    const room = withinRoom
      ? tradableQuantities(parameters, world.markets.stock(hubId, resourceId, at)).maxSale
      : Number.MAX_SAFE_INTEGER
    const quantity = Math.floor(Math.min(offered, room, cargo))
    if (quantity > 0) {
      lines.push({ resourceId, side: 'sale', quantity })
      cargo -= quantity
    }
  }
  return lines
}

/**
 * Sells goods to the hubs that pay the most for them, one freighter per hub while freighters are
 * free: the resources are grouped by their best hub, and the hub whose group is worth the most at
 * reference value goes first.
 *
 * @param world The world.
 * @param botId The bot.
 * @param at The instant, to which the bot is settled.
 * @param offer The units to sell, by resource.
 */
export function sellToBestHubs(
  world: EconomyWorld,
  botId: string,
  at: number,
  offer: ReadonlyMap<string, number>,
): void {
  const left = new Map([...offer].filter(([, units]) => units >= 1))
  while (left.size > 0 && world.freeFreighters(botId) > 0) {
    const groups = new Map<string, Units>()
    for (const [resourceId, units] of left) {
      const hubId = bestBidHub(world, at, resourceId)
      if (hubId === null) {
        left.delete(resourceId)
        continue
      }
      const group = groups.get(hubId) ?? new Map<string, number>()
      group.set(resourceId, units)
      groups.set(hubId, group)
    }
    const ranked = [...groups].sort(
      ([, left], [, right]) => valueOf(world.rules, right) - valueOf(world.rules, left),
    )
    const first = ranked[0]
    if (first === undefined) {
      return
    }
    const [hubId, group] = first
    const lines = saleLines(world, at, hubId, group, true)
    if (lines.length === 0 || !world.trade(botId, at, hubId, lines).ok) {
      return
    }
    for (const line of lines) {
      const rest = (left.get(line.resourceId) ?? 0) - line.quantity
      if (rest >= 1) {
        left.set(line.resourceId, rest)
      } else {
        left.delete(line.resourceId)
      }
    }
  }
}

/** The reference value of some units. */
export function valueOf(rules: HarnessRules, units: ReadonlyMap<string, number>): number {
  let value = 0
  for (const [resourceId, held] of units) {
    value += held * (rules.referenceValues.get(resourceId) ?? 0)
  }
  return value
}
