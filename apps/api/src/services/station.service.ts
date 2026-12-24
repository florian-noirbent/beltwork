import {
  STATION_SLOT_COUNT,
  type ActiveMiningOperation,
  type MiningOperationStatus,
  type StationSnapshotResponse,
} from '@beltwork/contracts'
import { randomUUID } from 'node:crypto'
import {
  buildStationBuilding,
  cancelStationConstruction,
  distanceUnits,
  findPointWithFallback,
  travelDurationMs,
  upgradeStationBuilding,
  type BuildOrder,
  type StationState,
} from '@beltwork/domain'
import { and, asc, eq, inArray, isNull } from 'drizzle-orm'
import {
  settleStationOfPlayerIdempotently,
  type IdempotentRequest,
} from '../application/idempotent-command.js'
import type { SettledStation, StationCommand } from '../application/settle-station.js'
import {
  toStationSnapshot,
  type BuildableBuildingDefinition,
} from '../application/station-snapshot.js'
import { recordStationNetWorth } from '../application/leaderboard/station-net-worth.js'
import { openPlayerWallet } from '../application/wallet.js'
import type { Tx } from '../db/client.js'
import {
  asteroid,
  miningOperations,
  scannedAsteroids,
  stationBuildings,
  stationInventory,
  stations,
} from '../db/schema.js'
import { ApiError } from '../errors/api-error.js'
import { mapRules } from '../map/config.js'
import type { AppServices } from '../types/api.js'
import { requestAsteroidBeltTopUp } from './asteroid-belt.service.js'
import { readStationPlacementRules, stationArea } from './station-placement.js'
import type { MiningDockRigConfig } from './mining-config.service.js'
import { idempotentSettleDeps } from './station-settlement.js'

const STATION_SPAWN_MAX_ATTEMPTS = 5_000

class StationBuildError extends ApiError<
  | 'station_not_found'
  | 'invalid_slot_index'
  | 'slot_occupied'
  | 'unsupported_building_type'
  | 'building_type_already_exists'
  | 'prerequisite_not_met'
  | 'construction_queue_full'
  | 'insufficient_resources'
  | 'building_not_found'
  | 'building_under_construction'
  | 'building_already_upgrading'
  | 'max_level_reached'
  | 'life_support_level_too_low'
  | 'construction_not_running'
> {}

type CreateStationBuildingInput = {
  buildingType: string
  slotIndex: number
}

type StationBuildingInput = {
  buildingId: string
}

const uuidLikePattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

function clampUnitInterval(value: number): number {
  return Math.max(0, Math.min(1, value))
}

/** In the order of `buildings.json`. */
function buildableBuildings(services: AppServices): readonly BuildableBuildingDefinition[] {
  return services.catalog.config.buildings.buildings.filter((building) => building.enabled)
}

function findBuildableBuilding(
  services: AppServices,
  buildingType: string,
): BuildableBuildingDefinition | undefined {
  const building = services.catalog.buildingsById.get(buildingType)
  return building?.enabled ? building : undefined
}

/**
 * Creates the station of a new player with its starting kit and wallet, or returns the id of the
 * one they have.
 *
 * The first settle burns what the startup buildings consume from the creation on, and schedules the
 * wake event. No station lock is needed: no other transaction can see the station before the
 * commit. The starting grant locks the treasury, so concurrent creations queue on that row.
 */
export async function createStationForPlayer(
  services: AppServices,
  playerId: string,
): Promise<string> {
  const mapConfig = mapRules(services.catalog)

  const spawnedAt = services.clock.now()
  const { point: stationPoint, usedFallback } = findPointWithFallback({
    worldBounds: stationArea(mapConfig),
    maxAttempts: STATION_SPAWN_MAX_ATTEMPTS,
    ...(await readStationPlacementRules(services.db, mapConfig, spawnedAt)),
    // A new station's position needs no reproducibility.
    random01: Math.random,
  })

  const { newStation } = services.catalog.config
  const insertedStationId = await services.db.transaction(async (tx) => {
    const [insertedStation] = await tx
      .insert(stations)
      .values({
        playerId,
        x: stationPoint.x,
        y: stationPoint.y,
        spawnedAt,
        lastSimulatedAt: spawnedAt,
      })
      .onConflictDoNothing({
        target: stations.playerId,
      })
      .returning({
        id: stations.id,
      })

    if (!insertedStation) {
      return null
    }

    if (newStation.startup_buildings.length > 0) {
      await tx.insert(stationBuildings).values(
        newStation.startup_buildings.map((building) => ({
          stationId: insertedStation.id,
          buildingType: building.building_id,
          slotIndex: building.slot_index,
          level: building.level,
          status: 'idle' as const,
          createdAt: spawnedAt,
          updatedAt: spawnedAt,
        })),
      )
    }

    if (newStation.startup_resources.length > 0) {
      await tx.insert(stationInventory).values(
        newStation.startup_resources.map((resource) => ({
          stationId: insertedStation.id,
          resourceKey: resource.resource_key,
          amount: resource.amount,
        })),
      )
    }

    await openPlayerWallet(services.ledger, tx, {
      playerId,
      startingCredits: newStation.starting_credits,
      effectiveAt: spawnedAt,
    })

    if (mapConfig.asteroidSpawnRules.stationScanGuarantee !== null) {
      await requestAsteroidBeltTopUp(tx, {
        trigger: 'station_created',
        stationId: insertedStation.id,
        at: spawnedAt,
      })
    }

    const created = await services.stationRepository.load(tx, insertedStation.id)
    if (created === null) {
      throw new Error(`the station ${insertedStation.id} was not created`)
    }
    await recordStationNetWorth(
      { netWorths: services.stationNetWorths, netWorthValuation: services.netWorthValuation },
      tx,
      created,
    )

    return insertedStation.id
  })

  if (insertedStationId === null) {
    const [existingStation] = await services.db
      .select({
        id: stations.id,
      })
      .from(stations)
      .where(eq(stations.playerId, playerId))
      .limit(1)

    if (!existingStation) {
      throw new Error('failed_to_create_station')
    }

    return existingStation.id
  }

  if (usedFallback) {
    services.logger.warn(
      {
        playerId,
        maxAttempts: STATION_SPAWN_MAX_ATTEMPTS,
        x: stationPoint.x,
        y: stationPoint.y,
      },
      'station_spawn_fallback',
    )
  }

  return insertedStationId
}

/** Oldest first. The settle has saved the operations before this read. */
async function readActiveMiningOperations(
  tx: Tx,
  station: StationState,
  rigConfig: MiningDockRigConfig,
): Promise<ActiveMiningOperation[]> {
  const activeMiningOperations = await tx
    .select({
      id: miningOperations.id,
      asteroid_id: miningOperations.asteroidId,
      status: miningOperations.status,
      phase_started_at: miningOperations.phaseStartedAt,
      phase_finish_at: miningOperations.phaseFinishAt,
      quantity: miningOperations.quantity,
      quantity_target: miningOperations.quantityTarget,
      cargo_capacity: miningOperations.cargoCapacity,
      estimated_asteroid_remaining_units: miningOperations.estimatedAsteroidRemainingUnits,
      asteroid_remaining_units_at_launch: miningOperations.asteroidRemainingUnitsAtLaunch,
      mining_rate_units_per_min: miningOperations.miningRateUnitsPerMin,
      travel_ms: miningOperations.travelMs,
    })
    .from(miningOperations)
    .where(and(eq(miningOperations.stationId, station.id), isNull(miningOperations.completedAt)))
    .orderBy(asc(miningOperations.startedAt), asc(miningOperations.id))

  const activeOperationAsteroidIds = activeMiningOperations.map(
    (operation) => operation.asteroid_id,
  )
  const operationAsteroidRows =
    activeOperationAsteroidIds.length === 0
      ? []
      : await tx
          .select({
            id: asteroid.id,
            x: asteroid.x,
            y: asteroid.y,
          })
          .from(asteroid)
          .where(inArray(asteroid.id, activeOperationAsteroidIds))
  const operationAsteroidById = new Map(
    operationAsteroidRows.map((asteroidRow) => [asteroidRow.id, asteroidRow]),
  )
  const scanRows =
    activeOperationAsteroidIds.length === 0
      ? []
      : await tx
          .select({
            asteroidId: scannedAsteroids.asteroidId,
            remainingUnits: scannedAsteroids.remainingUnits,
          })
          .from(scannedAsteroids)
          .where(
            and(
              eq(scannedAsteroids.playerId, station.playerId),
              inArray(scannedAsteroids.asteroidId, activeOperationAsteroidIds),
            ),
          )
  const scannedRemainingByAsteroidId = new Map(
    scanRows.map((scanRow) => [scanRow.asteroidId, scanRow.remainingUnits]),
  )

  const resolveReturnOriginProgress = (operation: (typeof activeMiningOperations)[number]) => {
    if (operation.status !== 'returning') {
      return null
    }

    const asteroidCoordinates = operationAsteroidById.get(operation.asteroid_id)
    if (!asteroidCoordinates) {
      return 1
    }

    const fullTravelMs = travelDurationMs(
      distanceUnits(station.position, asteroidCoordinates),
      rigConfig.moveSpeedUnitsPerMin,
    )
    if (fullTravelMs <= 0) {
      return 1
    }

    const returnPhaseFinishAtMs = operation.phase_finish_at?.getTime()
    if (typeof returnPhaseFinishAtMs !== 'number' || Number.isNaN(returnPhaseFinishAtMs)) {
      return 1
    }

    const currentReturnMs = returnPhaseFinishAtMs - operation.phase_started_at.getTime()
    return clampUnitInterval(currentReturnMs / fullTravelMs)
  }

  return activeMiningOperations.map((operation) => ({
    id: operation.id,
    asteroid_id: operation.asteroid_id,
    status: operation.status as MiningOperationStatus,
    phase_started_at: operation.phase_started_at.toISOString(),
    phase_finish_at: operation.phase_finish_at ? operation.phase_finish_at.toISOString() : null,
    return_origin_progress: resolveReturnOriginProgress(operation),
    quantity: operation.quantity,
    quantity_target: operation.quantity_target,
    cargo_capacity: operation.cargo_capacity,
    estimated_asteroid_remaining_units:
      scannedRemainingByAsteroidId.get(operation.asteroid_id) ??
      operation.estimated_asteroid_remaining_units ??
      null,
    asteroid_remaining_units_at_launch: operation.asteroid_remaining_units_at_launch,
    mining_rate_units_per_min: operation.mining_rate_units_per_min,
    travel_ms: operation.travel_ms,
  }))
}

/** In the transaction of the settle. */
export async function readStationSnapshot(
  services: AppServices,
  tx: Tx,
  settled: SettledStation,
): Promise<StationSnapshotResponse> {
  const station = settled.state
  return toStationSnapshot(station, {
    buildableBuildings: buildableBuildings(services),
    buildingDefinitions: services.catalog.buildingsById,
    miningDockRig: services.miningDockRig,
    activeMiningOperations: await readActiveMiningOperations(tx, station, services.miningDockRig),
    nextChangeAt: settled.nextChangeAt,
    stationRules: services.stationRules,
    stationTiers: services.catalog.config.buildings.station_tiers,
  })
}

/**
 * Settles at the clock time, applies the command if any and returns the snapshot, in one
 * transaction under the station lock (ADR-0003). A command that throws rolls the settle back with
 * it. With an idempotency key it runs at most once.
 */
export function settleAndSnapshot(
  services: AppServices,
  playerId: string,
  command?: StationCommand,
  idempotency: IdempotentRequest<StationSnapshotResponse> | null = null,
): Promise<StationSnapshotResponse | null> {
  return settleStationOfPlayerIdempotently(
    idempotentSettleDeps(services),
    {
      playerId,
      effectiveAt: services.clock.now().getTime(),
      trigger: command ? 'command' : 'read',
      command,
      idempotency,
    },
    (tx, settled) => readStationSnapshot(services, tx, settled),
  )
}

/** A read is a settle with no command. */
export function getStationSnapshotForPlayer(
  services: AppServices,
  playerId: string,
): Promise<StationSnapshotResponse | null> {
  return settleAndSnapshot(services, playerId)
}

/** A refusal is thrown, and the settle rolls back with it. */
function buildCommand(order: BuildOrder): StationCommand {
  return (state, at) => {
    const result = buildStationBuilding(state, at, order)
    if (!result.ok) {
      throw new StationBuildError(result.refusal.code)
    }
    return result.state
  }
}

/**
 * With the definitions of every building of the catalog, so a building whose type is no longer
 * `enabled` can still be upgraded.
 */
function upgradeCommand(services: AppServices, buildingId: string): StationCommand {
  return (state, at) => {
    const result = upgradeStationBuilding(
      state,
      at,
      buildingId,
      services.catalog.buildingsById,
      services.stationRules,
    )
    if (!result.ok) {
      throw new StationBuildError(result.refusal.code)
    }
    return result.state
  }
}

/**
 * With the definitions of every building of the catalog, so the job of a building whose type is no
 * longer `enabled` can still be cancelled.
 */
function cancelCommand(services: AppServices, buildingId: string): StationCommand {
  return (state, at) => {
    const result = cancelStationConstruction(state, at, buildingId, services.catalog.buildingsById)
    if (!result.ok) {
      throw new StationBuildError(result.refusal.code)
    }
    return result.state
  }
}

export async function createStationBuildingForPlayer(
  services: AppServices,
  playerId: string,
  input: CreateStationBuildingInput,
  idempotency: IdempotentRequest<StationSnapshotResponse> | null = null,
): Promise<StationSnapshotResponse> {
  if (
    !Number.isInteger(input.slotIndex) ||
    input.slotIndex < 1 ||
    input.slotIndex > STATION_SLOT_COUNT
  ) {
    throw new StationBuildError('invalid_slot_index')
  }

  const definition = findBuildableBuilding(services, input.buildingType)
  if (!definition) {
    throw new StationBuildError('unsupported_building_type')
  }

  const snapshot = await settleAndSnapshot(
    services,
    playerId,
    buildCommand({
      id: randomUUID(),
      buildingType: input.buildingType,
      slotIndex: input.slotIndex,
      definition,
    }),
    idempotency,
  )
  if (!snapshot) {
    throw new StationBuildError('station_not_found')
  }
  return snapshot
}

export async function upgradeStationBuildingForPlayer(
  services: AppServices,
  playerId: string,
  input: StationBuildingInput,
  idempotency: IdempotentRequest<StationSnapshotResponse> | null = null,
): Promise<StationSnapshotResponse> {
  if (!uuidLikePattern.test(input.buildingId)) {
    throw new StationBuildError('building_not_found')
  }

  const snapshot = await settleAndSnapshot(
    services,
    playerId,
    upgradeCommand(services, input.buildingId),
    idempotency,
  )
  if (!snapshot) {
    throw new StationBuildError('station_not_found')
  }
  return snapshot
}

/** The refund may unblock a factory job in the same settle. */
export async function cancelStationConstructionForPlayer(
  services: AppServices,
  playerId: string,
  input: StationBuildingInput,
  idempotency: IdempotentRequest<StationSnapshotResponse> | null = null,
): Promise<StationSnapshotResponse> {
  if (!uuidLikePattern.test(input.buildingId)) {
    throw new StationBuildError('building_not_found')
  }

  const snapshot = await settleAndSnapshot(
    services,
    playerId,
    cancelCommand(services, input.buildingId),
    idempotency,
  )
  if (!snapshot) {
    throw new StationBuildError('station_not_found')
  }
  return snapshot
}
