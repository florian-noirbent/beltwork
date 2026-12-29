import { evaluateStat, factoryCycleDurationMs, type FactoryBlueprint } from '@beltwork/domain'
import type { GameRules } from './rules.js'
import { addUnits, unitsOf, type Units } from './units.js'
import { availableUnits, builtLevel, type GameView } from './view.js'

const HOUR_MS = 3_600_000

/** Units on top of what earlier needs take. */
export type Need = readonly [resource: string, units: number]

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

export function canRun(view: GameView, blueprint: FactoryBlueprint): boolean {
  const level = builtLevel(view, blueprint.buildingType)
  return level > 0 && level >= blueprint.minBuildingLevel
}

export function outputOf(blueprint: FactoryBlueprint, resource: string): number {
  return blueprint.outputs.find((line) => line.resourceKey === resource)?.amount ?? 0
}

interface Balance {
  /**
   * The units that are neither held nor on their way and, through the blueprints the station can
   * run, the inputs that would make them, down to the raw resources.
   */
  readonly demand: Units
  /** The units held or on their way that no need takes. */
  readonly spare: Units
}

/** Every unit held is counted once. */
export function balanceFor(view: GameView, rules: GameRules, needs: readonly Need[]): Balance {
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
  return { demand, spare: available }
}

export function cycleMs(view: GameView, rules: GameRules, blueprint: FactoryBlueprint): number {
  const speed = rules.station.factoryBuildings.get(blueprint.buildingType)?.speed
  const level = Math.max(1, builtLevel(view, blueprint.buildingType))
  return factoryCycleDurationMs(
    blueprint.baseDurationSec,
    speed === undefined ? 1 : evaluateStat(speed, level),
    1000,
  )
}

/** At least 1. */
export function absenceCycles(
  view: GameView,
  rules: GameRules,
  blueprint: FactoryBlueprint,
): number {
  const absenceMs = rules.play.absence_hours * HOUR_MS
  return Math.max(1, Math.floor(absenceMs / cycleMs(view, rules, blueprint)))
}
