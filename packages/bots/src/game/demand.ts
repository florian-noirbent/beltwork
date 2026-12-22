import { evaluateStat, factoryCycleDurationMs, type FactoryBlueprint } from '@beltwork/domain'
import type { GameRules } from './rules.js'
import { addUnits, unitsOf, type Units } from './units.js'
import { availableUnits, builtLevel, type GameView } from './view.js'

const HOUR_MS = 3_600_000

/** One thing to hold: units of a resource, on top of what earlier needs take. */
export type Need = readonly [resource: string, units: number]

/**
 * The blueprint that makes a resource and that the station can run now: the first of the config
 * whose building is built at the level it asks for.
 *
 * @returns The blueprint, or `null` for a raw resource or one the station cannot make yet.
 */
export function producerOf(
  view: GameView,
  rules: GameRules,
  resource: string,
): FactoryBlueprint | null {
  for (const blueprint of rules.station.blueprints.values()) {
    if (outputOf(blueprint, resource) > 0 && canRun(view, blueprint)) {
      return blueprint
    }
  }
  return null
}

/** Whether the station has the building of a blueprint at the level it asks for. */
export function canRun(view: GameView, blueprint: FactoryBlueprint): boolean {
  const level = builtLevel(view, blueprint.buildingType)
  return level > 0 && level >= blueprint.minBuildingLevel
}

/** The units of a resource that one cycle of a blueprint makes. */
export function outputOf(blueprint: FactoryBlueprint, resource: string): number {
  return blueprint.outputs.find((line) => line.resourceKey === resource)?.amount ?? 0
}

/**
 * What a station lacks to meet its needs: the units it neither holds nor awaits and, through the
 * blueprints it can run, the inputs that would make them, down to the raw resources. Every unit
 * held is counted once, against the first need that reaches it.
 *
 * @param needs What to hold, the most important first.
 * @returns The units lacking, by resource, every one above zero.
 */
export function demandFor(view: GameView, rules: GameRules, needs: readonly Need[]): Units {
  const available = new Map(availableUnits(view))
  const demand = new Map<string, number>()
  const open = [...needs]
  for (let need = open.shift(); need !== undefined; need = open.shift()) {
    const [resource, units] = need
    const taken = Math.min(unitsOf(available, resource), units)
    available.set(resource, unitsOf(available, resource) - taken)
    const rest = units - taken
    if (rest <= 0) {
      continue
    }
    addUnits(demand, resource, rest)
    const blueprint = producerOf(view, rules, resource)
    if (blueprint === null) {
      continue
    }
    const cycles = Math.ceil(rest / outputOf(blueprint, resource))
    for (const input of blueprint.inputs) {
      open.push([input.resourceKey, cycles * input.amount])
    }
  }
  return demand
}

/** How long one cycle of a blueprint takes in the station's building at full speed. */
export function cycleMs(view: GameView, rules: GameRules, blueprint: FactoryBlueprint): number {
  const speed = rules.station.factoryBuildings.get(blueprint.buildingType)?.speed
  const level = Math.max(1, builtLevel(view, blueprint.buildingType))
  return factoryCycleDurationMs(
    blueprint.baseDurationSec,
    speed === undefined ? 1 : evaluateStat(speed, level),
    1000,
  )
}

/** The cycles of a blueprint that fit in the absence between two sessions, at least 1. */
export function absenceCycles(
  view: GameView,
  rules: GameRules,
  blueprint: FactoryBlueprint,
): number {
  const absenceMs = rules.play.absence_hours * HOUR_MS
  return Math.max(1, Math.floor(absenceMs / cycleMs(view, rules, blueprint)))
}
