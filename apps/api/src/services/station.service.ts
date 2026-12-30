import {
  STATION_SLOT_COUNT,
  type ActiveMiningOperation,
  type StationSnapshotResponse,
} from '@beltwork/contracts'
import { randomUUID } from 'node:crypto'
import {
  cancelRunningConstruction,
  cancelWaitingConstruction,
  findPointWithFallback,
  moveStationBuilding,
  orderBuild,
  orderUpgrade,
  type MiningOperation,
  type StationState,
} from '@beltwork/domain'
import { and, eq, inArray } from 'drizzle-orm'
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
import { scannedAsteroids, stationBuildings, stationInventory, stations } from '../db/schema.js'
import { ApiError } from '../errors/api-error.js'
import { mapRules } from '../map/config.js'
import type { AppServices } from '../types/api.js'
import { requestAsteroidBeltTopUp } from './asteroid-belt.service.js'
import { parkingDistances, readStationPlacementRules, stationArea } from './station-placement.js'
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
  | 'vip_required'
  | 'needed_by_queue'
  | 'queue_item_not_found'
> {}

type CreateStationBuildingInput = {
  buildingType: string
  slotIndex: number
  /** The player asked to queue the job behind the running one. */
  queue?: boolean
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

/**
 * The active mining operations of a settled station in the form of the snapshot, oldest first. It
 * reads only what the aggregate does not hold: the player's latest scan of each asteroid, for its
 * estimated remaining units.
 */
async function readActiveMiningOperations(
  tx: Tx,
  station: StationState,
): Promise<ActiveMiningOperation[]> {
  const operations = station.miningOperations
    .filter((operation) => operation.completedAt === null)
    .sort((a, b) => a.startedAt - b.startedAt || (a.id < b.id ? -1 : 1))
  if (operations.length === 0) {
    return []
  }

  const scans = await tx
    .select({
      asteroidId: scannedAsteroids.asteroidId,
      remainingUnits: scannedAsteroids.remainingUnits,
    })
    .from(scannedAsteroids)
    .where(
      and(
        eq(scannedAsteroids.playerId, station.playerId),
        inArray(
          scannedAsteroids.asteroidId,
          operations.map((operation) => operation.asteroidId),
        ),
      ),
    )
  const scannedUnits = new Map(scans.map((scan) => [scan.asteroidId, scan.remainingUnits]))

  const returnOriginProgress = (operation: MiningOperation) => {
    if (operation.phase !== 'returning') {
      return null
    }
    if (operation.phaseFinishAt === null || operation.travelMs <= 0) {
      return 1
    }
    return clampUnitInterval(
      (operation.phaseFinishAt - operation.phaseStartedAt) / operation.travelMs,
    )
  }

  return operations.map((operation) => ({
    id: operation.id,
    asteroid_id: operation.asteroidId,
    status: operation.phase,
    started_at: new Date(operation.startedAt).toISOString(),
    phase_started_at: new Date(operation.phaseStartedAt).toISOString(),
    phase_finish_at:
      operation.phaseFinishAt === null ? null : new Date(operation.phaseFinishAt).toISOString(),
    return_origin_progress: returnOriginProgress(operation),
    quantity: operation.quantity,
    quantity_target: operation.quantityTarget,
    cargo_capacity: operation.cargoCapacity,
    estimated_asteroid_remaining_units:
      scannedUnits.get(operation.asteroidId) ?? operation.estimatedAsteroidRemainingUnits,
    asteroid_remaining_units_at_launch: operation.asteroidRemainingUnitsAtLaunch,
    mining_rate_units_per_min: operation.miningRateUnitsPerMin,
    travel_ms: operation.travelMs,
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
    tradeDock: services.tradeDock,
    activeMiningOperations: await readActiveMiningOperations(tx, station),
    nextChangeAt: settled.nextChangeAt,
    stationRules: services.stationRules,
    parkingDistances: parkingDistances(mapRules(services.catalog)),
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
function constructionCommand(
  order: (
    state: StationState,
    at: number,
  ) =>
    | { readonly ok: true; readonly state: StationState }
    | { readonly ok: false; readonly refusal: { readonly code: StationBuildError['code'] } },
): StationCommand {
  return (state, at) => {
    const result = order(state, at)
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
    constructionCommand((state, at) =>
      orderBuild(
        state,
        at,
        { id: randomUUID(), queue: false, ...input, definition },
        services.stationRules,
      ),
    ),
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
  input: StationBuildingInput & Pick<CreateStationBuildingInput, 'queue'>,
  idempotency: IdempotentRequest<StationSnapshotResponse> | null = null,
): Promise<StationSnapshotResponse> {
  if (!uuidLikePattern.test(input.buildingId)) {
    throw new StationBuildError('building_not_found')
  }

  const snapshot = await settleAndSnapshot(
    services,
    playerId,
    constructionCommand((state, at) =>
      orderUpgrade(
        state,
        at,
        { jobId: randomUUID(), queue: false, ...input },
        services.stationRules,
      ),
    ),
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
    constructionCommand((state, at) =>
      cancelRunningConstruction(state, at, input.buildingId, services.stationRules),
    ),
    idempotency,
  )
  if (!snapshot) {
    throw new StationBuildError('station_not_found')
  }
  return snapshot
}

/** Swaps the building with whatever holds the slot. Nothing that runs or waits is disturbed. */
export async function moveStationBuildingForPlayer(
  services: AppServices,
  playerId: string,
  input: StationBuildingInput & Pick<CreateStationBuildingInput, 'slotIndex'>,
  idempotency: IdempotentRequest<StationSnapshotResponse> | null = null,
): Promise<StationSnapshotResponse> {
  if (!uuidLikePattern.test(input.buildingId)) {
    throw new StationBuildError('building_not_found')
  }

  const snapshot = await settleAndSnapshot(
    services,
    playerId,
    constructionCommand((state) => moveStationBuilding(state, input.buildingId, input.slotIndex)),
    idempotency,
  )
  if (!snapshot) {
    throw new StationBuildError('station_not_found')
  }
  return snapshot
}

/** With a full refund, like the cancel of the running job. */
export async function cancelWaitingBuildForPlayer(
  services: AppServices,
  playerId: string,
  jobId: string,
  idempotency: IdempotentRequest<StationSnapshotResponse> | null = null,
): Promise<StationSnapshotResponse> {
  const snapshot = await settleAndSnapshot(
    services,
    playerId,
    constructionCommand((state) => cancelWaitingConstruction(state, jobId, services.stationRules)),
    idempotency,
  )
  if (!snapshot) {
    throw new StationBuildError('station_not_found')
  }
  return snapshot
}
