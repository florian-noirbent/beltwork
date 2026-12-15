import type { DeepReadonly, GameCatalog, LevelScaling } from '@beltwork/game-config'
import { findLevelScaling } from '../buildings/level-scaling.js'

/** One input or output line of a blueprint: a whole number of units of one resource. */
export interface RecipeLine {
  /** Resource id in `resources.json`. */
  readonly resourceKey: string
  /** Whole units per cycle, at least 1. */
  readonly amount: number
}

/** A blueprint of `blueprints.json`, as the factory rules read it (ADR-0006). */
export interface FactoryBlueprint {
  /** Blueprint id in `blueprints.json`. */
  readonly id: string
  /** Building type that runs the blueprint, such as `refinery`. */
  readonly buildingType: string
  /** Taken from the inventory at the start of every cycle. */
  readonly inputs: readonly RecipeLine[]
  /** Added to the inventory at the end of every cycle, raised by the output efficiency. */
  readonly outputs: readonly RecipeLine[]
  /** Duration of a cycle at a speed of 1 and a station efficiency factor of 1, in seconds. */
  readonly baseDurationSec: number
  /** Lowest level of the building at which a job of this blueprint may start. */
  readonly minBuildingLevel: number
}

/** The level stats of a building type that runs blueprints (ADR-0006, sections 2 and 3). */
export interface FactoryBuildingRules {
  /** The building's `level_scaling` entry of the speed stat. */
  readonly speed: DeepReadonly<LevelScaling>
  /** Its entry of the output efficiency stat, or `null` when it does not scale that stat. */
  readonly efficiency: DeepReadonly<LevelScaling> | null
}

/**
 * The game config that the station simulation reads, in the shape its rules use. It is an input of
 * `simulateStation`, `nextChangeAt` and `runStartPass` like the time is: the domain never loads
 * config itself. {@link stationRulesFromCatalog} builds it from the catalog, once at API boot from
 * roadmap item `P1-07b` on, and tests build small ones by hand.
 */
export interface StationRules {
  /** Every blueprint, by blueprint id. */
  readonly blueprints: ReadonlyMap<string, FactoryBlueprint>
  /** The stats of every building type that runs at least one blueprint, by building type. */
  readonly factoryBuildings: ReadonlyMap<string, FactoryBuildingRules>
}

/** The part of the catalog that {@link stationRulesFromCatalog} reads. */
export type StationRulesCatalog = {
  readonly config: Pick<GameCatalog['config'], 'blueprints' | 'buildings'>
}

/**
 * Builds the station rules from the validated game catalog: the blueprints of `blueprints.json`,
 * and for each building that runs one, its `level_scaling` entries of the stats that
 * `global_rules.speed_scaling_stat` and `global_rules.efficiency_scaling_stat` name.
 *
 * @example
 * // At API boot, next to the catalog:
 * const stationRules = stationRulesFromCatalog(catalog)
 * // stationRules.factoryBuildings.get('refinery')?.speed.stat === 'production_speed_multiplier'
 *
 * @param catalog The validated catalog (`loadGameCatalog`), or any value with its `config`.
 * @returns The station rules.
 * @throws Error when a building that runs a blueprint does not scale the speed stat. The config
 * check `blueprint-buildings-scale-speed` refuses such a config at boot, so this is a bug.
 */
export function stationRulesFromCatalog(catalog: StationRulesCatalog): StationRules {
  const { blueprints, global_rules: globalRules } = catalog.config.blueprints
  const buildingsById = new Map(
    catalog.config.buildings.buildings.map((building) => [building.id, building]),
  )

  const factoryBuildings = new Map<string, FactoryBuildingRules>()
  for (const blueprint of blueprints) {
    const buildingType = blueprint.building_id
    if (factoryBuildings.has(buildingType)) {
      continue
    }
    const levelScaling = buildingsById.get(buildingType)?.level_scaling ?? []
    const speed = findLevelScaling(levelScaling, globalRules.speed_scaling_stat)
    if (speed === undefined) {
      throw new Error(
        `building ${buildingType} runs blueprints but does not scale ${globalRules.speed_scaling_stat}`,
      )
    }
    factoryBuildings.set(buildingType, {
      speed,
      efficiency: findLevelScaling(levelScaling, globalRules.efficiency_scaling_stat) ?? null,
    })
  }

  return {
    blueprints: new Map(
      blueprints.map((blueprint): [string, FactoryBlueprint] => [
        blueprint.id,
        {
          id: blueprint.id,
          buildingType: blueprint.building_id,
          inputs: blueprint.inputs.map(toRecipeLine),
          outputs: blueprint.outputs.map(toRecipeLine),
          baseDurationSec: blueprint.base_duration_sec,
          minBuildingLevel: blueprint.unlock_prereqs.building_level_min,
        },
      ]),
    ),
    factoryBuildings,
  }
}

function toRecipeLine(item: { readonly resource_id: string; readonly amount: number }): RecipeLine {
  return { resourceKey: item.resource_id, amount: item.amount }
}
