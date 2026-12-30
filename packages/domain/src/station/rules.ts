import type { DeepReadonly, GameCatalog, LevelScaling } from '@beltwork/game-config'
import { findLevelScaling } from '../buildings/level-scaling.js'
import type { MiningDocksRules, MiningLaunchRules } from '../mining/docks.js'
import type { MiningRules } from '../mining/phase-ends.js'
import type { BuildingConstruction } from './commands/build.js'
import type { ThrusterRules } from './drift.js'
import { efficiencyFloorPermille } from './efficiency.js'
import type { BuildingActiveHeat, BuildingHeatRules, HeatRules } from './heat.js'
import type { LifeSupportRules } from './life-support.js'
import type { BuildingPowerRole, BuildingPowerRules, PowerRules } from './power.js'
import { cubicMetresToWholeCm3, type StorageRules } from './storage.js'
import type { VipRules } from './vip-speed.js'
import {
  consumptionRateMillionthsPerMs,
  type ConsumptionRate,
  type ConsumptionRules,
} from './water.js'

const MS_PER_DAY = 86_400_000

export interface RecipeLine {
  readonly resourceKey: string
  readonly amount: number
}

/** See ADR-0006. */
export interface FactoryBlueprint {
  readonly id: string
  readonly buildingType: string
  readonly inputs: readonly RecipeLine[]
  readonly outputs: readonly RecipeLine[]
  /** At a speed and a station factor of 1. */
  readonly baseDurationSec: number
  readonly minBuildingLevel: number
  /** Draw while a cycle runs, at level 1. */
  readonly basePowerKw: number
  /** Heat while a cycle runs, at level 1. */
  readonly baseHeatHps: number
}

export interface FactoryBuildingRules {
  readonly speed: DeepReadonly<LevelScaling>
  /** `null` when the building does not scale that stat. */
  readonly efficiency: DeepReadonly<LevelScaling> | null
}

/** What may wait behind the running construction and the rigs of a VIP. */
interface QueueRules {
  readonly waitingBuilds: number
  readonly waitingTripsPerRig: number
}

/**
 * The game config that the station simulation reads. The domain never loads config itself: {@link
 * stationRulesFromCatalog} builds it from the catalog.
 */
export interface StationRules {
  readonly blueprints: ReadonlyMap<string, FactoryBlueprint>
  readonly factoryBuildings: ReadonlyMap<string, FactoryBuildingRules>
  readonly storage: StorageRules
  readonly consumption: ConsumptionRules
  readonly power: PowerRules
  readonly heat: HeatRules
  readonly lifeSupport: LifeSupportRules
  /** `null` when no building moves the station. */
  readonly thrusters: ThrusterRules | null
  readonly efficiencyFloorPermille: number
  readonly maxBatchCycles: number
  readonly mining: MiningRules & MiningLaunchRules
  /** By building type. A rig that is away keeps the cargo its launch fixed. */
  readonly rigCargoScaling: ReadonlyMap<string, DeepReadonly<LevelScaling>>
  readonly vip: VipRules
  /** Every building of the config, by type. */
  readonly construction: ReadonlyMap<string, BuildingConstruction>
  readonly queue: QueueRules
}

type StationRulesCatalog = {
  readonly config: Pick<
    GameCatalog['config'],
    'asteroids' | 'blueprints' | 'buildings' | 'resources' | 'shop'
  >
}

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
    thrusters: thrusterRulesFromCatalog(catalog),
    efficiencyFloorPermille: efficiencyFloorPermille(
      catalog.config.buildings.station_constraints.efficiency_floor,
    ),
    vip: {
      buildSpeedMultiplier: catalog.config.shop.vip.build_speed_multiplier,
      shipSpeedMultiplier: catalog.config.shop.vip.ship_speed_multiplier,
    },
    maxBatchCycles: globalRules.max_batch_cycles,
    mining: {
      compositions: new Map(
        catalog.config.asteroids.asteroid_templates.map((template) => [
          template.id,
          template.composition,
        ]),
      ),
      yieldMultipliers: new Map(
        catalog.config.asteroids.asteroid_templates.map((template) => [
          template.id,
          template.yield_multiplier,
        ]),
      ),
      docks: miningDocksRulesFromCatalog(catalog),
    },
    rigCargoScaling: scalingOfStat(catalog, catalog.config.asteroids.mining_rules.rig_cargo_stat),
    construction: buildingsById,
    queue: {
      waitingBuilds: catalog.config.shop.vip.waiting_builds,
      waitingTripsPerRig: catalog.config.shop.vip.waiting_trips_per_rig,
    },
  }
}

/** `null` when no building has a rig, or one that does not scale what the rules read. */
function miningDocksRulesFromCatalog(catalog: StationRulesCatalog): MiningDocksRules | null {
  const { rig_slot_stat, mining_rate_stat, rig_cargo_stat } = catalog.config.asteroids.mining_rules
  for (const { id, level_scaling, operational_rules } of catalog.config.buildings.buildings) {
    const rig = operational_rules?.rig
    const rigSlotScaling = findLevelScaling(level_scaling, rig_slot_stat)
    const miningRateScaling = findLevelScaling(level_scaling, mining_rate_stat)
    const rigCargoScaling = findLevelScaling(level_scaling, rig_cargo_stat)
    if (
      rig !== undefined &&
      rigSlotScaling !== undefined &&
      'per_level_add_every_n_levels' in rigSlotScaling &&
      miningRateScaling !== undefined &&
      rigCargoScaling !== undefined
    ) {
      return {
        buildingType: id,
        moveSpeedUnitsPerMin: rig.move_speed_units_per_min,
        miningSpeedUnitsPerMin: rig.mining_speed_units_per_min,
        rigSlotScaling,
        miningRateScaling,
        rigCargoScaling,
      }
    }
  }
  return null
}

function thrusterRulesFromCatalog(catalog: StationRulesCatalog): ThrusterRules | null {
  for (const { id, level_scaling, operational_rules } of catalog.config.buildings.buildings) {
    const thruster = operational_rules?.thruster
    if (thruster === undefined) {
      continue
    }
    const speedScaling = findLevelScaling(level_scaling, thruster.speed_stat)
    if (speedScaling === undefined) {
      throw new Error(`building ${id} has thrusters but does not scale ${thruster.speed_stat}`)
    }
    return {
      buildingType: id,
      speedScaling,
      consumesPerUnit: Object.entries(thruster.consumes_per_unit).map(([resourceKey, amount]) => ({
        resourceKey,
        amount,
      })),
      maxCourseMs: thruster.max_course_days * MS_PER_DAY,
    }
  }
  return null
}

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

type BuildingRoleKind = BuildingPowerRole['kind']

/**
 * A factory runs a blueprint, a rig dock has `operational_rules.rig`, a generator scales the
 * power generation stat, and the thrusters have `operational_rules.thruster`. Config gives a building at most one role
 * (`building-power-keys-match-role`).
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
      if (building.operational_rules?.thruster !== undefined) {
        return [building.id, 'thruster']
      }
      return [building.id, 'passive']
    }),
  )
}

function missingRoleKey(buildingId: string, key: string): Error {
  return new Error(`building ${buildingId} has no ${key}, which its role needs`)
}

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
      case 'thruster':
        role = { kind: 'thruster' }
        break
      case 'passive':
        role = { kind: 'passive' }
        break
    }
    buildings.set(building.id, { idleKw: idle_kw, role })
  }
  return { buildings, launchPowerCheck: constraints.launch_power_check }
}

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
      case 'thruster':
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
 * Config refuses a volume that is not a whole number of cm3, so the conversion only removes the
 * binary error.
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
