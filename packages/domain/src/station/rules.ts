import type { DeepReadonly, GameCatalog, LevelScaling } from '@beltwork/game-config'
import { findLevelScaling } from '../buildings/level-scaling.js'
import type { MiningRig } from '../mining/operation.js'
import type { MiningRules } from '../mining/phase-ends.js'
import { cubicMetresToWholeCm3, type StorageRules } from './storage.js'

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
  /** Unit volumes and storage capacity (ADR-0007, section 8). */
  readonly storage: StorageRules
  /**
   * Largest number of cycles of a batch job that a start may order (ADR-0006, section 4), from
   * `global_rules.max_batch_cycles` of `blueprints.json`.
   */
  readonly maxBatchCycles: number
  /** The rig and the asteroid compositions that the phases of a mining operation read. */
  readonly mining: MiningRules
}

/** The part of the catalog that {@link stationRulesFromCatalog} reads. */
export type StationRulesCatalog = {
  readonly config: Pick<
    GameCatalog['config'],
    'asteroids' | 'blueprints' | 'buildings' | 'resources'
  >
}

/**
 * Builds the station rules from the validated game catalog: the blueprints of `blueprints.json`,
 * and for each building that runs one, its `level_scaling` entries of the stats that
 * `global_rules.speed_scaling_stat` and `global_rules.efficiency_scaling_stat` name, and
 * `global_rules.max_batch_cycles`; the
 * `base_volume_m3` of every resource of `resources.json` in whole cubic centimetres, and the
 * `level_scaling` entry of every building that scales the stat that
 * `station_constraints.storage_capacity_stat` of `buildings.json` names; and the rig it is given
 * with the composition of every asteroid template of `asteroids.json`.
 *
 * The rig is a parameter, not read here: the API reads the rig of the mining docks once at boot,
 * with the check that refuses a config without one (`miningDockRigConfig`), and passes it on.
 *
 * @example
 * // At API boot, next to the catalog:
 * const stationRules = stationRulesFromCatalog(catalog, miningDockRigConfig(catalog))
 * // stationRules.factoryBuildings.get('refinery')?.speed.stat === 'production_speed_multiplier'
 * // stationRules.storage.volumesCm3.get('metals') === 800
 *
 * @param catalog The validated catalog (`loadGameCatalog`), or any value with its `config`.
 * @param miningRig The rig of the mining docks.
 * @returns The station rules.
 * @throws Error when a building that runs a blueprint does not scale the speed stat. The config
 * check `blueprint-buildings-scale-speed` refuses such a config at boot, so this is a bug.
 */
export function stationRulesFromCatalog(
  catalog: StationRulesCatalog,
  miningRig: MiningRig,
): StationRules {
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
    storage: storageRulesFromCatalog(catalog),
    maxBatchCycles: globalRules.max_batch_cycles,
    mining: {
      rig: {
        cargoUnits: miningRig.cargoUnits,
        moveSpeedUnitsPerMin: miningRig.moveSpeedUnitsPerMin,
        miningSpeedUnitsPerMin: miningRig.miningSpeedUnitsPerMin,
      },
      compositions: new Map(
        catalog.config.asteroids.asteroid_templates.map((template) => [
          template.id,
          template.composition,
        ]),
      ),
    },
  }
}

/**
 * The storage rules of the catalog. Config refuses a volume that is not a whole number of cm3, so
 * the conversion only removes the binary error of the decimal value.
 */
function storageRulesFromCatalog(catalog: StationRulesCatalog): StorageRules {
  const capacityStat = catalog.config.buildings.station_constraints.storage_capacity_stat
  const capacityScaling = new Map<string, DeepReadonly<LevelScaling>>()
  for (const building of catalog.config.buildings.buildings) {
    const scaling = findLevelScaling(building.level_scaling, capacityStat)
    if (scaling !== undefined) {
      capacityScaling.set(building.id, scaling)
    }
  }
  return {
    volumesCm3: new Map(
      catalog.config.resources.resources.map((resource): [string, number] => [
        resource.id,
        cubicMetresToWholeCm3(resource.base_volume_m3),
      ]),
    ),
    capacityScaling,
  }
}

function toRecipeLine(item: { readonly resource_id: string; readonly amount: number }): RecipeLine {
  return { resourceKey: item.resource_id, amount: item.amount }
}
