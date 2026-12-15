import {
  STATION_SLOT_COUNT,
  type ActiveMiningOperation,
  type MiningOperationStatus,
  type StationSnapshotResponse,
} from '@beltwork/contracts'
import { randomUUID } from 'node:crypto'
import {
  distanceUnits,
  findPointWithFallback,
  stationSpawnRules,
  travelDurationMs,
  type StationBuildingState,
  type StationState,
} from '@beltwork/domain'
import { and, asc, eq, inArray, isNull } from 'drizzle-orm'
import {
  settleStationOfPlayerIdempotently,
  type IdempotentRequest,
} from '../application/idempotent-command.js'
import type { StationCommand } from '../application/settle-station.js'
import { toStationSnapshot } from '../application/station-snapshot.js'
import { openPlayerWallet } from '../application/wallet.js'
import type { Tx } from '../db/client.js'
import {
  asteroid,
  miningOperations,
  scannedAsteroids,
  stationInventory,
  stations,
} from '../db/schema.js'
import { ApiError } from '../errors/api-error.js'
import { mapRules, spawnDistances } from '../map/config.js'
import type { AppServices } from '../types/api.js'
import type { MiningDockRigConfig } from './mining-config.service.js'
import { idempotentSettleDeps } from './station-settlement.js'

const STATION_SPAWN_MAX_ATTEMPTS = 5_000
export const BUILDING_UPGRADE_DURATION_MS = 60_000
/**
 * Event that completed one upgrade before the settle sequence existed. No code schedules it any
 * more: an upgrade completes in the station simulation, and the station's wake event
 * (`station.wake.v1`) is due at its finish. Its handler still settles the rows of that type that
 * were queued before.
 */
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
 * oldest first. The settle has saved the operations of the aggregate before this read, so the
 * rows are those of the settled station. The snapshot reads beside them what the aggregate does
 * not hold: the asteroid positions give the progress of a return, and the player's latest scan of
 * each asteroid gives its estimated remaining units.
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
      asteroid_remaining_units_at_launch: miningOperations.asteroidRemainingUnitsAtLaunch,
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
  }))
}

/**
 * Builds the HTTP snapshot of a settled station: the aggregate mapped by `toStationSnapshot`,
 * with the active mining operations read beside it in the same transaction.
 *
 * @param services Application services.
 * @param tx Transaction of the settle, still holding the station lock.
 * @param station The station as the settle saved it.
 * @returns The snapshot.
 */
export async function readStationSnapshot(
  services: AppServices,
  tx: Tx,
  station: StationState,
): Promise<StationSnapshotResponse> {
  return toStationSnapshot(station, {
    buildableBuildings: temporaryBuildableBuildings,
    miningDockRig: services.miningDockRig,
    activeMiningOperations: await readActiveMiningOperations(tx, station, services.miningDockRig),
  })
}

/**
 * Settles the player's station at the clock time, applies a command if one is given, and returns
 * the snapshot of the result, all in one transaction under the station lock
 * (`settleStationOfPlayerIdempotently`, ADR-0003). A command that throws rolls the settle back
 * with it. A command sent with an idempotency key runs at most once for that key: a repeated
 * request gets the stored snapshot of the first.
 *
 * @param services Application services.
 * @param playerId Owner of the station.
 * @param command The command, or none for a read.
 * @param idempotency The idempotency key of the command's request, or `null`.
 * @returns The snapshot, or `null` when the player has no station.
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
    (tx, settled) => readStationSnapshot(services, tx, settled.state),
  )
}

/**
 * Reads the player's station as the HTTP snapshot. A read is a settle with no command: the
 * station is locked, simulated up to the clock time and saved, its journal entries are written
 * and its wake row is moved, before the snapshot is read in the same transaction.
 *
 * @param services Application services.
 * @param playerId Owner of the station.
 * @returns The snapshot, or `null` when the player has no station.
 */
export function getStationSnapshotForPlayer(
  services: AppServices,
  playerId: string,
): Promise<StationSnapshotResponse | null> {
  return settleAndSnapshot(services, playerId)
}

/**
 * The build command under the current temporary rules (`docs/architecture.md`, section 4.4): the
 * station has no building of the type and nothing in the slot, and the building is added at
 * level 1, at once and for free. Roadmap item `P2-03` replaces it with the construction rules of
 * the domain.
 *
 * @param building The new building's id, type and slot.
 * @returns The command.
 */
function buildCommand(building: {
  id: string
  buildingType: string
  slotIndex: number
}): StationCommand {
  return (state) => {
    if (state.buildings.some((existing) => existing.buildingType === building.buildingType)) {
      throw new StationBuildError('building_type_already_exists')
    }
    if (state.buildings.some((existing) => existing.slotIndex === building.slotIndex)) {
      throw new StationBuildError('slot_occupied')
    }

    const added: StationBuildingState = { ...building, level: 1, upgrade: null, job: null }
    return {
      ...state,
      buildings: [...state.buildings, added].sort((a, b) => a.slotIndex - b.slotIndex),
    }
  }
}

/**
 * The upgrade command under the current temporary rules (`docs/architecture.md`, section 4.4):
 * the building belongs to the station and has no running upgrade, and its upgrade starts at the
 * settle instant and finishes `BUILDING_UPGRADE_DURATION_MS` later. An upgrade that finished by
 * the settle instant has completed in step 3, so the building may be upgraded again at once.
 * Roadmap item `P2-04` replaces it with the construction rules of the domain.
 *
 * @param buildingId Building to upgrade.
 * @returns The command.
 */
function upgradeCommand(buildingId: string): StationCommand {
  return (state, at) => {
    const building = state.buildings.find((existing) => existing.id === buildingId)
    if (!building) {
      throw new StationBuildError('building_not_found')
    }
    if (building.upgrade) {
      throw new StationBuildError('building_already_upgrading')
    }

    const upgrade = { startedAt: at, finishAt: at + BUILDING_UPGRADE_DURATION_MS }
    return {
      ...state,
      buildings: state.buildings.map((existing) =>
        existing.id === buildingId ? { ...existing, upgrade } : existing,
      ),
    }
  }
}

/**
 * Builds a building on the player's station (`POST /v1/station/buildings`): settles the station
 * and applies `buildCommand` in one transaction.
 *
 * @param services Application services.
 * @param playerId Owner of the station.
 * @param input Building type and slot.
 * @param idempotency The idempotency key of the request, or `null` (`settleAndSnapshot`).
 * @returns The snapshot after the build, or the stored one of the key's first request.
 * @throws StationBuildError for a slot out of range, a type that cannot be built, a type the
 *   station has, a slot that is taken, or a player without a station.
 */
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

  if (!isTemporaryBuildableBuildingId(input.buildingType)) {
    throw new StationBuildError('unsupported_building_type')
  }

  const snapshot = await settleAndSnapshot(
    services,
    playerId,
    buildCommand({
      id: randomUUID(),
      buildingType: input.buildingType,
      slotIndex: input.slotIndex,
    }),
    idempotency,
  )
  if (!snapshot) {
    throw new StationBuildError('station_not_found')
  }
  return snapshot
}

/**
 * Starts the upgrade of a building of the player's station
 * (`PATCH /v1/station/buildings/:buildingId`): settles the station and applies `upgradeCommand`
 * in one transaction. The settle moves the station's wake row to the upgrade's finish, unless
 * another change comes first.
 *
 * @param services Application services.
 * @param playerId Owner of the station.
 * @param input Building to upgrade.
 * @param idempotency The idempotency key of the request, or `null` (`settleAndSnapshot`).
 * @returns The snapshot after the upgrade started, or the stored one of the key's first request.
 * @throws StationBuildError for a building that is not the station's, one that is upgrading, or a
 *   player without a station.
 */
export async function upgradeStationBuildingForPlayer(
  services: AppServices,
  playerId: string,
  input: UpgradeStationBuildingInput,
  idempotency: IdempotentRequest<StationSnapshotResponse> | null = null,
): Promise<StationSnapshotResponse> {
  if (!uuidLikePattern.test(input.buildingId)) {
    throw new StationBuildError('building_not_found')
  }

  const snapshot = await settleAndSnapshot(
    services,
    playerId,
    upgradeCommand(input.buildingId),
    idempotency,
  )
  if (!snapshot) {
    throw new StationBuildError('station_not_found')
  }
  return snapshot
}
