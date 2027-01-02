import { gameText } from '../../i18n/gameText'
import type {
  BuildableBuilding as BuildableBuildingResponse,
  BuildingNextLevel as BuildingNextLevelResponse,
  MapAsteroid as MapAsteroidResponse,
  MapShip as MapShipResponse,
  MapSnapshotResponse,
  OpenHelpRequest,
  StationFactoryJob,
  StationPlace,
  StationSnapshotResponse,
  StationStatus,
} from '@beltwork/contracts'
import type {
  ConstructionLevelRow,
  FactoryJobRow,
  HelpCrate,
  HelpRequest,
  MapAsteroidCourse,
  MapShip,
  MapSnapshot,
  MapStationPlace,
  MapStationUpdate,
  StationSnapshot,
  StationStatusRow,
} from '../../types/app'

export function toStationPlace({
  id,
  x,
  y,
  course,
}: { id: string } & StationPlace): MapStationPlace {
  return {
    id,
    x,
    y,
    course: course && {
      to: { x: course.to_x, y: course.to_y },
      speedUnitsPerHour: course.speed_units_per_hour,
      startedAt: course.started_at === null ? null : Date.parse(course.started_at),
    },
  }
}

export function toHelpCrate({
  id,
  resources,
  reputation,
}: Omit<OpenHelpRequest, 'expires_at'>): HelpCrate {
  return {
    id,
    resources: resources.map((line) => ({ resourceKey: line.resource_key, amount: line.amount })),
    reputation,
  }
}

export function toHelpRequest(request: OpenHelpRequest): HelpRequest {
  return { ...toHelpCrate(request), expiresAtMs: Date.parse(request.expires_at) }
}

/** A station in the answer to the poll of the map. */
export function toStationUpdate(
  station: { id: string; help_request: OpenHelpRequest | null } & StationPlace,
): MapStationUpdate {
  return {
    ...toStationPlace(station),
    helpRequest: station.help_request && toHelpRequest(station.help_request),
  }
}

export function toStationSnapshot(payload: StationSnapshotResponse): StationSnapshot {
  return {
    ...toStationPlace(payload),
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
      name: gameText(building.name),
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
    freighterCapacity: payload.freighter_capacity,
    drift:
      payload.drift === null
        ? null
        : {
            speedUnitsPerHour: payload.drift.speed_units_per_hour,
            reachUnits: payload.drift.reach_units,
            consumes: payload.drift.consumes.map((line) => ({
              resourceKey: line.resource_key,
              rateMillionthsPerMs: line.rate_millionths_per_ms,
            })),
            parking: {
              minBorderDistance: payload.drift.min_border_distance,
              minHubDistance: payload.drift.min_hub_distance,
              minStationDistance: payload.drift.min_station_distance,
            },
          },
    activeMiningOperations: payload.active_mining_operations.map((operation) => ({
      id: operation.id,
      asteroidId: operation.asteroid_id,
      status: operation.status,
      startedAt: operation.started_at,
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
    constructionQueue: {
      capacity: payload.construction_queue.capacity,
      jobs: payload.construction_queue.jobs.map((job) => ({
        id: job.id,
        position: job.position,
        buildingId: job.building_id,
        buildingType: job.building_type,
        slotIndex: job.slot_index,
        level: job.level,
      })),
    },
    miningQueue: {
      capacity: payload.mining_queue.capacity,
      trips: payload.mining_queue.trips.map((trip) => ({
        id: trip.id,
        position: trip.position,
        asteroidId: trip.asteroid_id,
      })),
    },
    status: toStationStatusRow(payload.status),
    nextChangeAt: payload.next_change_at,
    tier: {
      tier: payload.tier.tier,
      name: gameText(payload.tier.name),
      totalLevels: payload.tier.total_levels,
      minTotalLevels: payload.tier.min_total_levels,
      next: payload.tier.next && {
        name: gameText(payload.tier.next.name),
        minTotalLevels: payload.tier.next.min_total_levels,
      },
    },
  }
}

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

export function toMapSnapshot(payload: MapSnapshotResponse): MapSnapshot {
  return {
    worldBounds: {
      minX: payload.world_bounds.min_x,
      maxX: payload.world_bounds.max_x,
      minY: payload.world_bounds.min_y,
      maxY: payload.world_bounds.max_y,
    },
    stations: payload.stations.map((station) => ({
      ...toStationUpdate(station),
      name: station.name,
      tier: station.tier,
    })),
    hubs: payload.hubs.map((hub) => ({
      id: hub.id,
      name: gameText(hub.name),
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

export function toMapShip(ship: MapShipResponse): MapShip {
  return {
    id: ship.id,
    stationId: ship.station_id,
    destination: toShipDestination(ship.destination),
    launchedAtMs: Date.parse(ship.launched_at),
    homeAtMs: Date.parse(ship.home_at),
    outboundMs: ship.outbound_ms,
    returnMs: ship.return_ms,
  }
}

function toShipDestination(destination: MapShipResponse['destination']): MapShip['destination'] {
  switch (destination.kind) {
    case 'asteroid':
      return { kind: 'asteroid', asteroidId: destination.asteroid_id }
    case 'hub':
      return { kind: 'hub', hubId: destination.hub_id }
    case 'meeting_point':
      return { kind: 'meeting_point', point: { x: destination.x, y: destination.y } }
  }
}

/** An unscanned asteroid has its course only. */
function toMapAsteroid(asteroid: MapAsteroidResponse): MapAsteroidCourse {
  const occupiedUntilMs =
    asteroid.occupied_until === null ? undefined : Date.parse(asteroid.occupied_until)
  if (!asteroid.is_scanned) {
    return {
      id: asteroid.id,
      x: asteroid.x,
      y: asteroid.y,
      positionedAtMs: Date.parse(asteroid.positioned_at),
      drift: asteroid.drift,
      occupiedUntilMs,
      isScanned: false,
    }
  }

  return {
    id: asteroid.id,
    x: asteroid.x,
    y: asteroid.y,
    positionedAtMs: Date.parse(asteroid.positioned_at),
    drift: asteroid.drift,
    occupiedUntilMs,
    isScanned: true,
    name: asteroid.name && gameText(asteroid.name),
    yieldMultiplier: asteroid.yield_multiplier,
    composition: asteroid.composition,
    templateId: asteroid.template_id,
    scannedRemainingUnits: asteroid.scanned_remaining_units,
    scannedAt: asteroid.scanned_at,
  }
}
