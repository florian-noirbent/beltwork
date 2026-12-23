import type {
  BuildableBuilding as BuildableBuildingResponse,
  BuildingNextLevel as BuildingNextLevelResponse,
  MapAsteroid as MapAsteroidResponse,
  MapSnapshotResponse,
  StationFactoryJob,
  StationSnapshotResponse,
  StationStatus,
} from '@beltwork/contracts'
import type {
  ConstructionLevelRow,
  FactoryJobRow,
  MapAsteroid,
  MapSnapshot,
  StationSnapshot,
  StationStatusRow,
} from '../../types/app'

/**
 * Maps the parsed API bodies of the station feature (types from `@beltwork/contracts`) to the
 * camelCase view models of `types/app.ts` that hooks and components use.
 */

/**
 * Maps a station snapshot body to the station view model.
 *
 * @param payload `GET /v1/station` body, or the body of any station command.
 * @returns The station view model.
 */
export function toStationSnapshot(payload: StationSnapshotResponse): StationSnapshot {
  return {
    id: payload.id,
    x: payload.x,
    y: payload.y,
    inventory: payload.inventory.map((item) => ({
      resourceKey: item.resource_key,
      amount: item.amount,
    })),
    buildings: payload.buildings.map((building) => ({
      id: building.id,
      type: building.building_type,
      level: building.level,
      status: building.status,
      upgradeStartedAt: building.upgrade_started_at,
      upgradeFinishAt: building.upgrade_finish_at,
      slotIndex: building.slot_index,
      factoryJob: building.factory_job === null ? null : toFactoryJobRow(building.factory_job),
      nextLevel: building.next_level
        ? {
            level: building.next_level.level,
            ...toConstructionLevel(building.next_level),
            effects: building.next_level.effects.map((effect) => ({ ...effect })),
            lifeSupportGateLevel: building.next_level.life_support_gate?.allowed_level ?? null,
          }
        : null,
    })),
    buildableBuildings: payload.buildable_buildings.map((building) => ({
      id: building.id,
      name: building.name,
      ...toConstructionLevel(building),
    })),
    miningRigCapacity: payload.mining_rig_capacity,
    docksMiningRateUnitsPerMin: payload.docks_mining_rate_units_per_min,
    miningRig:
      payload.mining_rig === null
        ? null
        : {
            cargoUnits: payload.mining_rig.cargo_units,
            moveSpeedUnitsPerMin: payload.mining_rig.move_speed_units_per_min,
          },
    activeMiningOperations: payload.active_mining_operations.map((operation) => ({
      id: operation.id,
      asteroidId: operation.asteroid_id,
      status: operation.status,
      phaseStartedAt: operation.phase_started_at,
      phaseFinishAt: operation.phase_finish_at,
      returnOriginProgress: operation.return_origin_progress,
      quantity: operation.quantity,
      quantityTarget: operation.quantity_target,
      cargoCapacity: operation.cargo_capacity,
      estimatedAsteroidRemainingUnits: operation.estimated_asteroid_remaining_units,
      asteroidRemainingUnitsAtLaunch: operation.asteroid_remaining_units_at_launch,
      miningRateUnitsPerMin: operation.mining_rate_units_per_min,
      travelMs: operation.travel_ms,
    })),
    status: toStationStatusRow(payload.status),
    nextChangeAt: payload.next_change_at,
    tier: { tier: payload.tier.tier, name: payload.tier.name },
  }
}

/**
 * Maps the constraint figures of the station body.
 *
 * @param status The `status` of the station body.
 * @returns The status view model.
 */
function toStationStatusRow(status: StationStatus): StationStatusRow {
  return {
    power: {
      generationW: status.power.generation_w,
      demandW: status.power.demand_w,
      factorPermille: status.power.factor_permille,
    },
    heat: {
      productionMhps: status.heat.production_mhps,
      dissipationMhps: status.heat.dissipation_mhps,
      factorPermille: status.heat.factor_permille,
    },
    storage: {
      usedCm3: status.storage.used_cm3,
      capacityCm3: status.storage.capacity_cm3,
      overCapacity: status.storage.over_capacity,
    },
    burnedResources: status.burned_resources.map((resource) => ({
      resourceKey: resource.resource_key,
      rateMillionthsPerMs: resource.rate_millionths_per_ms,
      dry: resource.dry,
      dryAt: resource.dry_at,
    })),
    lifeSupportDry: status.life_support_dry,
    efficiencyPermille: status.efficiency_permille,
    slowdownReason: status.slowdown_reason,
    allowedFactoryLevel: status.allowed_factory_level,
  }
}

/**
 * Maps the factory job of a building of the station body.
 *
 * @param job The `factory_job` of a building.
 * @returns The factory job view model.
 */
function toFactoryJobRow(job: StationFactoryJob): FactoryJobRow {
  return {
    blueprintId: job.blueprint_id,
    status: job.status,
    blockedReason: job.blocked_reason,
    targetCycles: job.target_cycles,
    cyclesCompleted: job.cycles_completed,
    cycleStartedAt: job.cycle_started_at,
    cycleFinishAt: job.cycle_finish_at,
    slowdownReason: job.slowdown_reason,
  }
}

/**
 * Maps what reaching one level takes, shared by a buildable entry and a building's next level.
 *
 * @param level A buildable entry or the `next_level` of a building.
 * @returns Its cost, duration and unmet prerequisites.
 */
function toConstructionLevel(
  level: BuildableBuildingResponse | BuildingNextLevelResponse,
): ConstructionLevelRow {
  return {
    cost: level.cost.map((line) => ({ resourceKey: line.resource_key, amount: line.amount })),
    durationSec: level.duration_sec,
    unmetPrerequisites: level.unmet_prerequisites.map((prerequisite) => ({
      buildingType: prerequisite.building_type,
      level: prerequisite.level,
      currentLevel: prerequisite.current_level,
    })),
  }
}

/**
 * Maps a map snapshot body to the map view model.
 *
 * @param payload `GET /v1/map` body.
 * @returns The map view model.
 */
export function toMapSnapshot(payload: MapSnapshotResponse): MapSnapshot {
  return {
    worldBounds: {
      minX: payload.world_bounds.min_x,
      maxX: payload.world_bounds.max_x,
      minY: payload.world_bounds.min_y,
      maxY: payload.world_bounds.max_y,
    },
    stations: payload.stations.map((station) => ({
      id: station.id,
      name: station.name,
      x: station.x,
      y: station.y,
      tier: station.tier,
    })),
    hubs: payload.hubs.map((hub) => ({
      id: hub.id,
      name: hub.name,
      operator: hub.operator,
      x: hub.x,
      y: hub.y,
    })),
    asteroids: payload.asteroids.map(toMapAsteroid),
    scanArea:
      payload.scan_area === null
        ? null
        : {
            x: payload.scan_area.x,
            y: payload.scan_area.y,
            rangeUnits: payload.scan_area.range_units,
          },
    cycler:
      payload.cycler === null
        ? null
        : {
            id: payload.cycler.week_id,
            opensAtMs: Date.parse(payload.cycler.opens_at),
            closesAtMs: Date.parse(payload.cycler.closes_at),
            path: {
              entry: { x: payload.cycler.path.entry.x, y: payload.cycler.path.entry.y },
              exit: { x: payload.cycler.path.exit.x, y: payload.cycler.path.exit.y },
            },
          },
  }
}

/**
 * Maps one asteroid of the map body. An unscanned asteroid has its position only.
 *
 * @param asteroid A scanned or unscanned asteroid of `GET /v1/map`.
 * @returns The asteroid view model.
 */
function toMapAsteroid(asteroid: MapAsteroidResponse): MapAsteroid {
  if (!asteroid.is_scanned) {
    return {
      id: asteroid.id,
      x: asteroid.x,
      y: asteroid.y,
      isScanned: false,
      inScanRange: asteroid.in_scan_range,
    }
  }

  return {
    id: asteroid.id,
    x: asteroid.x,
    y: asteroid.y,
    isScanned: true,
    inScanRange: asteroid.in_scan_range,
    name: asteroid.name,
    yieldMultiplier: asteroid.yield_multiplier,
    composition: asteroid.composition,
    templateId: asteroid.template_id,
    scannedRemainingUnits: asteroid.scanned_remaining_units,
    scannedAt: asteroid.scanned_at,
  }
}
