import type { DeepReadonly, GameCatalog, LevelScaling } from '@beltwork/game-config'
import { findLevelScaling } from '../buildings/level-scaling.js'
import type { MiningRules } from '../mining/phase-ends.js'
import { efficiencyFloorPermille } from './efficiency.js'
import type { BuildingActiveHeat, BuildingHeatRules, HeatRules } from './heat.js'
import type { LifeSupportRules } from './life-support.js'
import type { BuildingPowerRole, BuildingPowerRules, PowerRules } from './power.js'
import { cubicMetresToWholeCm3, type StorageRules } from './storage.js'
import {
  consumptionRateMillionthsPerMs,
  type ConsumptionRate,
  type ConsumptionRules,
} from './water.js'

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
  /**
   * Draw of the building while it runs a cycle of this blueprint, at level 1, in kW (ADR-0007,
   * section 4). The building's `power_rules.active_kw_scale_per_level` scales it with the level.
   */
  readonly basePowerKw: number
  /**
   * Heat of the building while it runs a cycle of this blueprint, at level 1, in heat units per
   * second (ADR-0007, section 5). The building's `heat_rules.active_hps_scale_per_level` scales it
   * with the level.
   */
  readonly baseHeatHps: number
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
  /** What each building type burns continuously (ADR-0007, section 6). */
  readonly consumption: ConsumptionRules
  /** Draw and generation of each building type, and the launch check (ADR-0007, sections 4, 10). */
  readonly power: PowerRules
  /** Heat of each building type and the dissipation stat (ADR-0007, section 5). */
  readonly heat: HeatRules
  /**
   * The life support buildings and their gate stat (ADR-0007, section 7, roadmap item `P4-05`):
   * the gate caps the level of the factories, and dry life support holds the factor at the floor.
   */
  readonly lifeSupport: LifeSupportRules
  /**
   * The efficiency floor in whole thousandths, from `station_constraints.efficiency_floor`
   * (ADR-0007, section 7): no cycle runs slower than this share of its full speed.
   */
  readonly efficiencyFloorPermille: number
  /**
   * Largest number of cycles of a batch job that a start may order (ADR-0006, section 4), from
   * `global_rules.max_batch_cycles` of `blueprints.json`.
   */
  readonly maxBatchCycles: number
  /** The asteroid compositions that the phases of a mining operation read. */
  readonly mining: MiningRules
  /**
   * The `level_scaling` entry of the rig cargo stat (`asteroids.json`
   * `mining_rules.rig_cargo_stat`) of every building that scales it, by building type. Only
   * `buildingLevelEffects` reads it: a rig that is away keeps the cargo its launch fixed.
   */
  readonly rigCargoScaling: ReadonlyMap<string, DeepReadonly<LevelScaling>>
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
 * `station_constraints.storage_capacity_stat` of `buildings.json` names; the
 * `operational_rules.consumes_per_sec` of every building in millionths of a unit per millisecond;
 * the power values of every building with its role (`BuildingPowerRole`): a factory runs a
 * blueprint, a rig dock has `operational_rules.rig`, and a generator scales the stat that
 * `station_constraints.power_generation_stat` names (config gives a building at most one role, the
 * reference rule `building-power-keys-match-role`); the heat values of every building for the
 * same role (`building-heat-keys-match-role`), the `level_scaling` entry of every building that
 * scales the stat that `station_constraints.heat_dissipation_stat` names, and
 * `station_constraints.efficiency_floor` in whole thousandths; the `level_scaling` entry of every
 * building that scales the stat that `station_constraints.factory_gate_stat` names, which makes it
 * life support; the composition of every asteroid template of `asteroids.json`; and the
 * `level_scaling` entry of every building that scales the stat that `mining_rules.rig_cargo_stat` of
 * `asteroids.json` names.
 *
 * Since roadmap item `P5-02` the phases of a mining operation read its rig's mining rate from the
 * operation, which the launch fixed, so the rules hold no rig,
 * only the cargo that each docks level gives, for the effect of an upgrade.
 *
 * @example
 * // At API boot, next to the catalog:
 * const stationRules = stationRulesFromCatalog(catalog)
 * // stationRules.factoryBuildings.get('refinery')?.speed.stat === 'production_speed_multiplier'
 * // stationRules.storage.volumesCm3.get('metals') === 800
 * // stationRules.consumption.get('fusion_reactor') // [{ resourceKey: 'water', millionthsPerMs: 50 }]
 *
 * @param catalog The validated catalog (`loadGameCatalog`), or any value with its `config`.
 * @returns The station rules.
 * @throws Error when a building that runs a blueprint does not scale the speed stat, or a building
 * lacks a power or heat key of its role. The config checks `blueprint-buildings-scale-speed`,
 * `building-power-keys-match-role` and `building-heat-keys-match-role` refuse such a config at
 * boot, so this is a bug.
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

  const roles = buildingRoleKinds(catalog, new Set(factoryBuildings.keys()))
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
          basePowerKw: blueprint.base_power_kw,
          baseHeatHps: blueprint.base_heat_hps,
        },
      ]),
    ),
    factoryBuildings,
    storage: storageRulesFromCatalog(catalog),
    consumption: consumptionRulesFromCatalog(catalog),
    power: powerRulesFromCatalog(catalog, roles),
    heat: heatRulesFromCatalog(catalog, roles),
    lifeSupport: {
      gateScaling: scalingOfStat(
        catalog,
        catalog.config.buildings.station_constraints.factory_gate_stat,
      ),
    },
    efficiencyFloorPermille: efficiencyFloorPermille(
      catalog.config.buildings.station_constraints.efficiency_floor,
    ),
    maxBatchCycles: globalRules.max_batch_cycles,
    mining: {
      compositions: new Map(
        catalog.config.asteroids.asteroid_templates.map((template) => [
          template.id,
          template.composition,
        ]),
      ),
    },
    rigCargoScaling: scalingOfStat(catalog, catalog.config.asteroids.mining_rules.rig_cargo_stat),
  }
}

/** The consumption rules of the catalog: what every building burns, as whole rates. */
function consumptionRulesFromCatalog(catalog: StationRulesCatalog): ConsumptionRules {
  const consumption = new Map<string, readonly ConsumptionRate[]>()
  for (const building of catalog.config.buildings.buildings) {
    const rates = Object.entries(building.operational_rules?.consumes_per_sec ?? {}).map(
      ([resourceKey, unitsPerSecond]): ConsumptionRate => ({
        resourceKey,
        millionthsPerMs: consumptionRateMillionthsPerMs(unitsPerSecond),
      }),
    )
    if (rates.length > 0) {
      consumption.set(building.id, rates)
    }
  }
  return consumption
}

/** The role of a building type (ADR-0007, section 2), which decides its power and its heat. */
type BuildingRoleKind = BuildingPowerRole['kind']

/**
 * The role of every building type of the catalog, by building type: a factory runs a blueprint, a
 * rig dock has `operational_rules.rig`, and a generator scales the stat that
 * `station_constraints.power_generation_stat` names. Config gives a building at most one role
 * (`building-power-keys-match-role`), and this reads the first in that order.
 */
function buildingRoleKinds(
  catalog: StationRulesCatalog,
  factoryTypes: ReadonlySet<string>,
): ReadonlyMap<string, BuildingRoleKind> {
  const generationStat = catalog.config.buildings.station_constraints.power_generation_stat
  return new Map(
    catalog.config.buildings.buildings.map((building): [string, BuildingRoleKind] => {
      if (factoryTypes.has(building.id)) {
        return [building.id, 'factory']
      }
      if (building.operational_rules?.rig !== undefined) {
        return [building.id, 'rig_dock']
      }
      if (findLevelScaling(building.level_scaling, generationStat) !== undefined) {
        return [building.id, 'generator']
      }
      return [building.id, 'passive']
    }),
  )
}

/** The error for a building that lacks a config key of its role. */
function missingRoleKey(buildingId: string, key: string): Error {
  return new Error(`building ${buildingId} has no ${key}, which its role needs`)
}

/** The power rules of the catalog: the values of each building type with its role. */
function powerRulesFromCatalog(
  catalog: StationRulesCatalog,
  roles: ReadonlyMap<string, BuildingRoleKind>,
): PowerRules {
  const constraints = catalog.config.buildings.station_constraints
  const buildings = new Map<string, BuildingPowerRules>()
  for (const building of catalog.config.buildings.buildings) {
    const { idle_kw, active_kw, active_kw_per_rig, active_kw_scale_per_level } =
      building.power_rules
    const missing = (key: string): Error => missingRoleKey(building.id, key)
    let role: BuildingPowerRole
    switch (roles.get(building.id) ?? 'passive') {
      case 'factory':
        if (active_kw_scale_per_level === undefined) {
          throw missing('power_rules.active_kw_scale_per_level')
        }
        role = { kind: 'factory', activeScalePerLevel: active_kw_scale_per_level }
        break
      case 'rig_dock':
        if (
          active_kw === undefined ||
          active_kw_per_rig === undefined ||
          active_kw_scale_per_level === undefined
        ) {
          throw missing('power_rules.active_kw, active_kw_per_rig or active_kw_scale_per_level')
        }
        role = {
          kind: 'rig_dock',
          activeKw: active_kw,
          activeKwPerRig: active_kw_per_rig,
          activeScalePerLevel: active_kw_scale_per_level,
        }
        break
      case 'generator': {
        const generation = findLevelScaling(
          building.level_scaling,
          constraints.power_generation_stat,
        )
        const dryKw = building.operational_rules?.dry_power_kw
        if (generation === undefined || dryKw === undefined) {
          throw missing('operational_rules.dry_power_kw')
        }
        role = { kind: 'generator', generation, dryKw }
        break
      }
      case 'passive':
        role = { kind: 'passive' }
        break
    }
    buildings.set(building.id, { idleKw: idle_kw, role })
  }
  return { buildings, launchPowerCheck: constraints.launch_power_check }
}

/**
 * The heat rules of the catalog: the values of each building type for its role, and the
 * dissipation stat of each building type that scales it.
 */
function heatRulesFromCatalog(
  catalog: StationRulesCatalog,
  roles: ReadonlyMap<string, BuildingRoleKind>,
): HeatRules {
  const dissipationStat = catalog.config.buildings.station_constraints.heat_dissipation_stat
  const buildings = new Map<string, BuildingHeatRules>()
  const dissipationScaling = new Map<string, DeepReadonly<LevelScaling>>()
  for (const building of catalog.config.buildings.buildings) {
    const { idle_hps, active_hps, active_hps_scale_per_level } = building.heat_rules
    const missing = (key: string): Error => missingRoleKey(building.id, key)
    let active: BuildingActiveHeat | null
    switch (roles.get(building.id) ?? 'passive') {
      case 'factory':
        if (active_hps_scale_per_level === undefined) {
          throw missing('heat_rules.active_hps_scale_per_level')
        }
        active = { source: 'blueprint', scalePerLevel: active_hps_scale_per_level }
        break
      case 'rig_dock':
      case 'generator':
        if (active_hps === undefined || active_hps_scale_per_level === undefined) {
          throw missing('heat_rules.active_hps or active_hps_scale_per_level')
        }
        active = {
          source: 'building',
          activeHps: active_hps,
          scalePerLevel: active_hps_scale_per_level,
        }
        break
      case 'passive':
        active = null
        break
    }
    buildings.set(building.id, { idleHps: idle_hps, active })
    const dissipation = findLevelScaling(building.level_scaling, dissipationStat)
    if (dissipation !== undefined) {
      dissipationScaling.set(building.id, dissipation)
    }
  }
  return { buildings, dissipationScaling }
}

/**
 * The storage rules of the catalog. Config refuses a volume that is not a whole number of cm3, so
 * the conversion only removes the binary error of the decimal value.
 */
function storageRulesFromCatalog(catalog: StationRulesCatalog): StorageRules {
  const capacityScaling = scalingOfStat(
    catalog,
    catalog.config.buildings.station_constraints.storage_capacity_stat,
  )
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

/**
 * The `level_scaling` entry of a stat of every building that scales it, by building type.
 *
 * @param catalog The catalog.
 * @param stat A stat name, such as `inventory_capacity_m3`.
 * @returns The entries, in the order of `buildings.json`.
 */
function scalingOfStat(
  catalog: StationRulesCatalog,
  stat: string,
): ReadonlyMap<string, DeepReadonly<LevelScaling>> {
  const scalingByType = new Map<string, DeepReadonly<LevelScaling>>()
  for (const building of catalog.config.buildings.buildings) {
    const scaling = findLevelScaling(building.level_scaling, stat)
    if (scaling !== undefined) {
      scalingByType.set(building.id, scaling)
    }
  }
  return scalingByType
}

function toRecipeLine(item: { readonly resource_id: string; readonly amount: number }): RecipeLine {
  return { resourceKey: item.resource_id, amount: item.amount }
}
