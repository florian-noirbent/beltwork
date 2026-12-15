import {
  STATION_SLOT_COUNT,
  type ActiveMiningOperation,
  type MiningOperationStatus,
  type StationSnapshotResponse,
} from '@beltwork/contracts'
import {
  distanceUnits,
  findPointWithFallback,
  stationSpawnRules,
  travelDurationMs,
  type StationState,
} from '@beltwork/domain'
import { and, asc, eq, inArray, isNull } from 'drizzle-orm'
import { toStationSnapshot } from '../application/station-snapshot.js'
import { openPlayerWallet } from '../application/wallet.js'
import type { Tx } from '../db/client.js'
import { withStationLock } from '../db/row-locks.js'
import {
  asteroid,
  domainEvents,
  miningOperations,
  scannedAsteroids,
  stationBuildings,
  stationInventory,
  stations,
} from '../db/schema.js'
import { ApiError } from '../errors/api-error.js'
import { mapRules, spawnDistances } from '../map/config.js'
import type { AppServices } from '../types/api.js'
import { isUniqueViolation } from '../utils/postgres-errors.js'
import type { MiningDockRigConfig } from './mining-config.service.js'
import { stationEventScope } from './domain-events/event-scope.js'

const STATION_SPAWN_MAX_ATTEMPTS = 5_000
export const BUILDING_UPGRADE_DURATION_MS = 60_000
export const STATION_BUILDING_UPGRADE_FINALIZE_EVENT_TYPE = 'station.building.upgrade.finalize.v1'

const temporaryBuildableBuildings = [
  { id: 'fusion_reactor', name: 'Fusion Reactor' },
  { id: 'life_support', name: 'Life Support' },
  { id: 'radiators', name: 'Radiators' },
  { id: 'mining_docks', name: 'Mining Docks' },
  { id: 'scanner_survey', name: 'Scanner and Survey' },
  { id: 'refinery', name: 'Refinery' },
  { id: 'assembler', name: 'Assembler' },
  { id: 'storage', name: 'Storage' },
] as const

type TemporaryBuildableBuildingId = (typeof temporaryBuildableBuildings)[number]['id']

/** Failure of a station building command, answered by the error handler with its code. */
export class StationBuildError extends ApiError<
  | 'station_not_found'
  | 'invalid_slot_index'
  | 'slot_occupied'
  | 'unsupported_building_type'
  | 'building_type_already_exists'
  | 'building_not_found'
  | 'building_already_upgrading'
> {}

type CreateStationBuildingInput = {
  buildingType: string
  slotIndex: number
}

type UpgradeStationBuildingInput = {
  buildingId: string
}

const uuidLikePattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

function clampUnitInterval(value: number): number {
  return Math.max(0, Math.min(1, value))
}

function isTemporaryBuildableBuildingId(value: string): value is TemporaryBuildableBuildingId {
  return temporaryBuildableBuildings.some((building) => building.id === value)
}

/**
 * Creates the station of a new player with its starting kit, in one transaction: the station row,
 * the starting inventory of `gameconfig/new-station.json`, and the player's wallet and transit
 * accounts with the starting grant paid from the treasury (`openPlayerWallet`). A player has one
 * station: when theirs exists already, nothing is written and its id is returned.
 *
 * The station's rows are inserted without the station lock: no other transaction can see the
 * station before this one commits. The grant locks the treasury, so concurrent creations queue on
 * that row for the rest of their transactions.
 *
 * @param services Application services.
 * @param playerId The new player.
 * @returns The id of the player's station.
 * @throws Error when the starting grant is above zero and the world bootstrap has not created the
 *   treasury.
 */
export async function createStationForPlayer(
  services: AppServices,
  playerId: string,
): Promise<string> {
  const mapConfig = mapRules(services.catalog)

  const existingStationPoints = await services.db
    .select({
      x: stations.x,
      y: stations.y,
    })
    .from(stations)

  const asteroidPoints = await services.db
    .select({
      x: asteroid.x,
      y: asteroid.y,
    })
    .from(asteroid)

  const { point: stationPoint, usedFallback } = findPointWithFallback({
    worldBounds: mapConfig.worldBounds,
    maxAttempts: STATION_SPAWN_MAX_ATTEMPTS,
    ...stationSpawnRules(spawnDistances(mapConfig), {
      hubs: mapConfig.hubPoints,
      stations: existingStationPoints,
      asteroids: asteroidPoints,
    }),
    // A new station's position needs no reproducibility, so it uses the platform's random source.
    random01: Math.random,
  })

  const spawnedAt = services.clock.now()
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

/**
 * Reads the station's mining operations that have not completed, in the form of the snapshot,
 * oldest first. Mining is not part of the station aggregate until roadmap item `P5-09`, so the
 * snapshot reads it beside the aggregate: the asteroid positions give the progress of a return,
 * and the player's latest scan of each asteroid gives its estimated remaining units.
 *
 * @param tx Transaction of the read.
 * @param station The station, for its id, owner and position.
 * @param rigConfig Rig settings, for the speed of a return.
 * @returns The operations in snapshot form.
 */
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
      asteroid_remaining_units_at_mining_start:
        miningOperations.asteroidRemainingUnitsAtMiningStart,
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
    asteroid_remaining_units_at_mining_start: operation.asteroid_remaining_units_at_mining_start,
  }))
}

/**
 * Reads the player's station as the HTTP snapshot: the station aggregate from the repository,
 * mapped by `toStationSnapshot`, with the active mining operations beside it. All reads run in one
 * transaction. It takes no station lock and writes nothing: settling on read comes with roadmap
 * item `P1-07b`.
 *
 * @param services Application services.
 * @param playerId Owner of the station.
 * @returns The snapshot, or `null` when the player has no station.
 */
export async function getStationSnapshotForPlayer(
  services: AppServices,
  playerId: string,
): Promise<StationSnapshotResponse | null> {
  return services.db.transaction(async (tx) => {
    const stationId = await services.stationRepository.findStationIdOfPlayer(tx, playerId)
    const station = stationId === null ? null : await services.stationRepository.load(tx, stationId)
    if (!station) {
      return null
    }

    return toStationSnapshot(station, {
      buildableBuildings: temporaryBuildableBuildings,
      miningDockRig: services.miningDockRig,
      activeMiningOperations: await readActiveMiningOperations(tx, station, services.miningDockRig),
    })
  })
}

export async function createStationBuildingForPlayer(
  services: AppServices,
  playerId: string,
  input: CreateStationBuildingInput,
): Promise<StationSnapshotResponse> {
  if (
    !Number.isInteger(input.slotIndex) ||
    input.slotIndex < 1 ||
    input.slotIndex > STATION_SLOT_COUNT
  ) {
    throw new StationBuildError('invalid_slot_index')
  }

  if (!isTemporaryBuildableBuildingId(input.buildingType)) {
    throw new StationBuildError('unsupported_building_type')
  }

  await services.db.transaction(async (tx) => {
    const [stationRow] = await tx
      .select({
        id: stations.id,
      })
      .from(stations)
      .where(eq(stations.playerId, playerId))
      .limit(1)

    // The station lock serializes slot assignment per station. The station may have been deleted
    // between the read and the lock.
    if (!stationRow || !(await withStationLock(tx, stationRow.id))) {
      throw new StationBuildError('station_not_found')
    }

    const buildingRows = await tx
      .select({
        id: stationBuildings.id,
        buildingType: stationBuildings.buildingType,
        slotIndex: stationBuildings.slotIndex,
      })
      .from(stationBuildings)
      .where(eq(stationBuildings.stationId, stationRow.id))

    if (buildingRows.some((row) => row.buildingType === input.buildingType)) {
      throw new StationBuildError('building_type_already_exists')
    }

    if (buildingRows.some((row) => row.slotIndex === input.slotIndex)) {
      throw new StationBuildError('slot_occupied')
    }

    try {
      const builtAt = services.clock.now()
      await tx.insert(stationBuildings).values({
        stationId: stationRow.id,
        slotIndex: input.slotIndex,
        buildingType: input.buildingType,
        level: 1,
        createdAt: builtAt,
        updatedAt: builtAt,
      })
    } catch (error) {
      if (isUniqueViolation(error)) {
        if (isUniqueViolation(error, 'station_buildings_station_slot_unique_idx')) {
          throw new StationBuildError('slot_occupied')
        }
        throw new StationBuildError('building_type_already_exists')
      }

      throw error
    }
  })

  const snapshot = await getStationSnapshotForPlayer(services, playerId)
  if (!snapshot) {
    throw new StationBuildError('station_not_found')
  }

  return snapshot
}

export async function upgradeStationBuildingForPlayer(
  services: AppServices,
  playerId: string,
  input: UpgradeStationBuildingInput,
): Promise<StationSnapshotResponse> {
  if (!uuidLikePattern.test(input.buildingId)) {
    throw new StationBuildError('building_not_found')
  }

  const [stationRow] = await services.db
    .select({
      id: stations.id,
    })
    .from(stations)
    .where(eq(stations.playerId, playerId))
    .limit(1)

  if (!stationRow) {
    throw new StationBuildError('station_not_found')
  }

  const now = services.clock.now()
  const dueAt = new Date(now.getTime() + BUILDING_UPGRADE_DURATION_MS)
  const upgradeStartedAtIso = now.toISOString()
  const upgradeEventIdempotencyKey = `station_building_upgrade:${input.buildingId}:${upgradeStartedAtIso}`

  await services.db.transaction(async (tx) => {
    // The station lock covers the station's buildings, so two upgrades of one building run one
    // after the other and the second sees `upgrade_started_at` set.
    if (!(await withStationLock(tx, stationRow.id))) {
      throw new StationBuildError('station_not_found')
    }

    const [buildingRow] = await tx
      .select({
        id: stationBuildings.id,
        upgradeStartedAt: stationBuildings.upgradeStartedAt,
      })
      .from(stationBuildings)
      .where(
        and(
          eq(stationBuildings.id, input.buildingId),
          eq(stationBuildings.stationId, stationRow.id),
        ),
      )
      .limit(1)

    if (!buildingRow) {
      throw new StationBuildError('building_not_found')
    }

    if (buildingRow.upgradeStartedAt) {
      throw new StationBuildError('building_already_upgrading')
    }

    await tx
      .update(stationBuildings)
      .set({
        upgradeStartedAt: now,
        updatedAt: now,
      })
      .where(eq(stationBuildings.id, input.buildingId))

    await tx.insert(domainEvents).values({
      ...stationEventScope(stationRow.id),
      eventType: STATION_BUILDING_UPGRADE_FINALIZE_EVENT_TYPE,
      payloadJson: {
        building_id: input.buildingId,
        upgrade_started_at: upgradeStartedAtIso,
      },
      idempotencyKey: upgradeEventIdempotencyKey,
      dueAt,
    })
  })

  const snapshot = await getStationSnapshotForPlayer(services, playerId)
  if (!snapshot) {
    throw new StationBuildError('station_not_found')
  }

  return snapshot
}
