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
  stationSpawnBounds,
  stationSpawnRules,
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
import { mapRules, spawnDistances } from '../map/config.js'
import type { AppServices } from '../types/api.js'
import { requestAsteroidBeltTopUp } from './asteroid-belt.service.js'
import type { MiningDockRigConfig } from './mining-config.service.js'
import { idempotentSettleDeps } from './station-settlement.js'

const STATION_SPAWN_MAX_ATTEMPTS = 5_000
/**
 * Event that completed one upgrade before the settle sequence existed. No code schedules it any
 * more: an upgrade completes in the station simulation, and the station's wake event
 * (`station.wake.v1`) is due at its finish. Its handler still settles the rows of that type that
 * were queued before.
 */
export const STATION_BUILDING_UPGRADE_FINALIZE_EVENT_TYPE = 'station.building.upgrade.finalize.v1'

/** Failure of a station building command, answered by the error handler with its code. */
export class StationBuildError extends ApiError<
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

/** The building an upgrade or a cancel acts on. */
type StationBuildingInput = {
  buildingId: string
}

const uuidLikePattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

function clampUnitInterval(value: number): number {
  return Math.max(0, Math.min(1, value))
}

/**
 * The buildings players may build: every building of the catalog whose `enabled` flag is set, in
 * the order of `buildings.json`.
 *
 * @param services Application services, for the catalog.
 * @returns The buildable definitions.
 */
function buildableBuildings(services: AppServices): readonly BuildableBuildingDefinition[] {
  return services.catalog.config.buildings.buildings.filter((building) => building.enabled)
}

/**
 * Finds a building players may build.
 *
 * @param services Application services, for the catalog.
 * @param buildingType Building id asked for.
 * @returns Its definition, or `undefined` when the catalog has no such building or it is not
 *   enabled.
 */
function findBuildableBuilding(
  services: AppServices,
  buildingType: string,
): BuildableBuildingDefinition | undefined {
  const building = services.catalog.buildingsById.get(buildingType)
  return building?.enabled ? building : undefined
}

/**
 * Creates the station of a new player with its starting kit, in one transaction: the station row,
 * the startup buildings of `gameconfig/new-station.json` (the pre-built core of decision D14, each
 * built and idle at its level in its slot), its starting inventory, and the player's wallet and
 * transit accounts with the starting grant paid from the treasury (`openPlayerWallet`). A player
 * has one station: when theirs exists already, nothing is written and its id is returned.
 *
 * The station stands at a random position at least `station_spawn_rules.min_border_distance` of
 * `map.json` from every side of the world (`stationSpawnBounds`), away from the hubs and, when
 * there is room, from the other stations and the asteroids (`stationSpawnRules`).
 *
 * The startup buildings are part of the station from its creation instant, which is also its
 * `last_simulated_at`, so the first settle burns what they consume from that instant on. That
 * settle also schedules the station's wake event (ADR-0003, section 3); creation schedules none.
 * While the station scan guarantee of `map.json` is on, creation asks for a belt top-up at its
 * instant (`requestAsteroidBeltTopUp`, roadmap item `P5-04`), so the worker soon gives the new
 * station its asteroids within the level 1 scan range. Last, it stores the new station's net worth
 * (`recordStationNetWorth`, ADR-0012, section 4), counted from the station as created, so the new
 * player is on the leaderboard from the start.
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
    worldBounds: stationSpawnBounds(
      mapConfig.worldBounds,
      mapConfig.stationSpawnRules.minBorderDistance,
    ),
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

/**
 * Builds the HTTP snapshot of a settled station: the aggregate mapped by `toStationSnapshot`,
 * with the active mining operations read beside it in the same transaction and the instant of its
 * next change.
 *
 * @param services Application services.
 * @param tx Transaction of the settle, still holding the station lock.
 * @param settled The station as the settle saved it, with its next change.
 * @returns The snapshot.
 */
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
    (tx, settled) => readStationSnapshot(services, tx, settled),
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
 * The build command: `buildStationBuilding` of the domain at the settle instant (ADR-0005). A
 * refusal is thrown as a `StationBuildError` with its code, and the settle rolls back with it.
 *
 * @param order The new building's id, type, slot and definition.
 * @returns The command.
 */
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
 * The upgrade command: `upgradeStationBuilding` of the domain at the settle instant (ADR-0005),
 * with the definitions of every building of the catalog, so a building whose type is no longer
 * `enabled` can still be upgraded, and the station rules, for the life support gate of a factory. A refusal is thrown as a `StationBuildError` with its code, and
 * the settle rolls back with it. An upgrade or a construction that finished by the settle instant
 * has completed in the simulation step of the settle, so the building may be upgraded at once.
 *
 * @param services Application services, for the catalog.
 * @param buildingId Building to upgrade.
 * @returns The command.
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
 * The cancel command: `cancelStationConstruction` of the domain at the settle instant (ADR-0005),
 * with the definitions of every building of the catalog, so the job of a building whose type is no
 * longer `enabled` can still be cancelled. A refusal is thrown as a `StationBuildError` with its
 * code, and the settle rolls back with it. A construction or an upgrade that finished by the
 * settle instant has completed in the simulation step of the settle, so it is refused with
 * `construction_not_running`.
 *
 * @param services Application services, for the catalog.
 * @param buildingId Building whose construction or upgrade to cancel.
 * @returns The command.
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

/**
 * Starts the construction of a building on the player's station (`POST /v1/station/buildings`):
 * settles the station and applies `buildCommand` in one transaction, under the station lock, so
 * two builds of one station run one after the other and the second sees the debit and the
 * construction of the first. The building is added at level 0, its cost leaves the inventory, and
 * the settle moves the station's wake row to the construction's finish, unless another change
 * comes first.
 *
 * @param services Application services.
 * @param playerId Owner of the station.
 * @param input Building type and slot.
 * @param idempotency The idempotency key of the request, or `null` (`settleAndSnapshot`).
 * @returns The snapshot after the build, or the stored one of the key's first request.
 * @throws StationBuildError for a slot out of range, a type the catalog does not have or does not
 *   enable, a type the station has, a slot that is taken, an unmet prerequisite, a running
 *   construction or upgrade, a station that does not hold the cost, or a player without a
 *   station.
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

/**
 * Starts the upgrade of a building of the player's station
 * (`PATCH /v1/station/buildings/:buildingId`): settles the station and applies `upgradeCommand`
 * in one transaction, under the station lock, so two upgrades of one station run one after the
 * other and the second sees the debit and the running job of the first. The cost of the next
 * level leaves the inventory, and the settle moves the station's wake row to the upgrade's
 * finish, unless another change comes first.
 *
 * @param services Application services.
 * @param playerId Owner of the station.
 * @param input Building to upgrade.
 * @param idempotency The idempotency key of the request, or `null` (`settleAndSnapshot`).
 * @returns The snapshot after the upgrade started, or the stored one of the key's first request.
 * @throws StationBuildError for a building that is not the station's, one under construction or
 *   upgrading, one at its `max_level`, a factory whose next level is above the level that life
 *   support allows, an unmet prerequisite, a running construction or upgrade of
 *   another building, a station that does not hold the cost, or a player without a station.
 */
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

/**
 * Cancels the running construction or upgrade of a building of the player's station
 * (`PATCH /v1/station/buildings/:buildingId` with `{ "action": "cancel" }`): settles the station
 * and applies `cancelCommand` in one transaction, under the station lock. The cost the job took
 * goes back to the inventory; a cancelled construction removes the building and frees its slot,
 * and a cancelled upgrade leaves the building at its level. The settle then runs the factory start
 * pass, which the refund may unblock, and moves the station's wake row to its next change, or
 * deletes it when there is none.
 *
 * @param services Application services.
 * @param playerId Owner of the station.
 * @param input Building whose job to cancel.
 * @param idempotency The idempotency key of the request, or `null` (`settleAndSnapshot`).
 * @returns The snapshot after the cancel, or the stored one of the key's first request.
 * @throws StationBuildError for a building that is not the station's, one that runs no
 *   construction or upgrade (also when it finished before the request), or a player without a
 *   station.
 */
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
