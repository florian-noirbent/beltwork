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

/** The decisions the bots share. They read the station and the rules only and change nothing. */

/** The first of the config that the station has built at the blueprint's level or above. */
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
 * The goal's units the station does not hold, and through the blueprints it can run, the inputs
 * that would make them, down to the raw resources. Rig cargo on its way counts as held. Every unit
 * held is counted once, against the first need that reaches it.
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

function canRunCycle(station: StationState, blueprint: FactoryBlueprint): boolean {
  return blueprint.inputs.every(
    (input) => (station.inventory.get(input.resourceKey) ?? 0) >= input.amount,
  )
}

/** In config order. */
function blueprintsOf(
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
 * Among those with the inputs of one cycle held, the one whose outputs lack the most reference
 * value.
 */
function blueprintForDemand(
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
 * The job is kept while it runs and its outputs are still lacking, and when `blueprintForDemand`
 * finds nothing better: a blocked continuous job retries by itself.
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

/** Whose nearest asteroid lies within the station's scan range. */
function reachableAsteroids(rules: HarnessRules, station: StationState): HarnessAsteroid[] {
  const area = stationScanArea(station, rules.scenario.scanner)
  if (area === null) {
    return []
  }
  return rules.asteroids.filter((asteroid) => asteroid.distance <= area.rangeUnits)
}

/** In one full rig load. */
function loadOf(rules: HarnessRules, station: StationState, asteroid: HarnessAsteroid): Units {
  const cargo = rigCargoUnits(station, rules.scenario.docks)
  return new Map(
    [...asteroid.composition].map(([resourceId, share]) => [resourceId, share * cargo]),
  )
}

/** An estimate, as the cargo split rounds. */
function incomingCargo(rules: HarnessRules, station: StationState): Units {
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

/** 1 without storage. */
export function storageShare(rules: HarnessRules, station: StationState): number {
  const storage = rules.scenario.station.storage
  const capacity = storageCapacityCm3(station.buildings, storage)
  return capacity === 0 ? 1 : storageUseCm3(station.inventory, storage) / capacity
}

/** The reachable one whose load holds the most units of what is lacking. */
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
 * The reachable one whose load the hubs would pay the most for now, counting only hubs with room
 * for a whole load.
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
 * Above `STORAGE_HIGH_SHARE` only when the station lacks water for its reactor and life support: a
 * full storage refuses launches and a full hub buys nothing, so a sensible player keeps room for
 * water.
 */
export function mayMine(rules: HarnessRules, station: StationState, waterReserve: number): boolean {
  if (storageShare(rules, station) < STORAGE_HIGH_SHARE) {
    return true
  }
  const water =
    (station.inventory.get('water') ?? 0) + (incomingCargo(rules, station).get('water') ?? 0)
  return water < waterReserve
}

/** Above it a bot stops mining and sells what it does not need. */
export const STORAGE_HIGH_SHARE = 0.7

/** Until a launch is refused. */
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

/** Zero when no hub has room for `units` more. */
function bestBid(world: EconomyWorld, at: number, resourceId: string, units: number): number {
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

/** Among the hubs that have room for a unit. */
function bestBidHub(world: EconomyWorld, at: number, resourceId: string): string | null {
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
 * In the order offered, within the freighter's cargo and, when `withinRoom`, the room the hub has
 * left.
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
 * One freighter per hub while freighters are free. The hub whose group of resources is worth the
 * most at reference value goes first.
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

function valueOf(rules: HarnessRules, units: ReadonlyMap<string, number>): number {
  let value = 0
  for (const [resourceId, held] of units) {
    value += held * (rules.referenceValues.get(resourceId) ?? 0)
  }
  return value
}
