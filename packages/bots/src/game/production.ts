import type { FactoryBlueprint } from '@beltwork/domain'
import type { StationBuilding } from '@beltwork/contracts'
import { absenceCycles, canRun } from './demand.js'
import type { GameRules } from './rules.js'
import { unitsOf, type Units } from './units.js'
import { availableUnits, buildingOf, inventoryOf, type GameView } from './view.js'

/** A factory job to start: a blueprint for a number of cycles. */
export interface JobOrder {
  readonly buildingId: string
  readonly blueprint: FactoryBlueprint
  readonly cycles: number
  readonly reason: string
}

/**
 * The job a factory should start for a demand, if any. It keeps a job that is running or waiting
 * while its products are lacking and it has enough cycles left. Otherwise it picks, among the
 * blueprints whose first cycle the station can pay without its reserves, the one whose products
 * lack the most reference value, for as many cycles as the demand, the inputs and the absence until
 * the next session allow.
 *
 * @param reserved Units that the factories may not use.
 * @returns The order, or `null` to leave the factory as it is.
 */
export function jobFor(
  view: GameView,
  rules: GameRules,
  buildingType: string,
  demand: Units,
  reserved: Units,
): JobOrder | null {
  const building = buildingOf(view, buildingType)
  if (building === undefined || building.level === 0) {
    return null
  }
  const held = inventoryOf(view)
  const expected = availableUnits(view)
  const free = (units: Units, resource: string): number =>
    unitsOf(units, resource) - unitsOf(reserved, resource)

  let best: { readonly blueprint: FactoryBlueprint; readonly value: number } | null = null
  for (const blueprint of rules.station.blueprints.values()) {
    if (blueprint.buildingType !== buildingType || !canRun(view, blueprint)) {
      continue
    }
    if (blueprint.inputs.some((input) => free(held, input.resourceKey) < input.amount)) {
      continue
    }
    const value = lackingValue(rules, blueprint, demand)
    if (value > (best?.value ?? 0)) {
      best = { blueprint, value }
    }
  }
  if (best === null) {
    return null
  }

  const { blueprint } = best
  const cycles = Math.max(
    1,
    Math.min(
      rules.station.maxBatchCycles,
      absenceCycles(view, rules, blueprint),
      wantedCycles(blueprint, demand),
      ...blueprint.inputs.map((input) =>
        Math.floor(free(expected, input.resourceKey) / input.amount),
      ),
    ),
  )
  if (keepsJob(rules, building, blueprint, cycles, demand)) {
    return null
  }
  const products = blueprint.outputs.map((line) => line.resourceKey).join(', ')
  return { buildingId: building.id, blueprint, cycles, reason: `the station lacks ${products}` }
}

function lackingValue(rules: GameRules, blueprint: FactoryBlueprint, demand: Units): number {
  return blueprint.outputs.reduce(
    (sum, line) =>
      sum + unitsOf(demand, line.resourceKey) * unitsOf(rules.values, line.resourceKey),
    0,
  )
}

/** The cycles that make everything lacking of a blueprint's products. */
function wantedCycles(blueprint: FactoryBlueprint, demand: Units): number {
  return Math.max(
    ...blueprint.outputs.map((line) => Math.ceil(unitsOf(demand, line.resourceKey) / line.amount)),
  )
}

/**
 * Whether the factory's job stays: a running job whose products are still lacking, or a waiting job
 * of the chosen blueprint (it starts again by itself), unless the chosen batch is more than twice
 * what is left of it.
 */
function keepsJob(
  rules: GameRules,
  building: StationBuilding,
  chosen: FactoryBlueprint,
  cycles: number,
  demand: Units,
): boolean {
  const job = building.factory_job
  if (job === null || job.status === 'completed') {
    return false
  }
  const current = rules.station.blueprints.get(job.blueprint_id)
  if (current === undefined) {
    return false
  }
  if (current.id === chosen.id) {
    const left = job.target_cycles === null ? Infinity : job.target_cycles - job.cycles_completed
    return cycles <= 2 * left
  }
  return job.status === 'running' && lackingValue(rules, current, demand) > 0
}
